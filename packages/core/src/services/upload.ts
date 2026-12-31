import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ConflictError } from "../db/store.ts";
import { type AssetPlan, type Storyboard, type VisualPick } from "../domain/index.ts";
import { loadProject } from "../pipeline/context.ts";
import { StageError } from "../pipeline/types.ts";
import type { Studio } from "../studio.ts";

export async function uploadVisual(studio: Studio, projectId: string, beatId: string, version: string, file: File, generated?: { generation: NonNullable<VisualPick["generation"]>; jobId: string; runId: string; signal: AbortSignal }) {
  const { store, storage, tools: { media } } = studio;
  const { channel, project, kit } = loadProject(studio, projectId);
  const board = store.latestArtifact<Storyboard>(projectId, "storyboard");
  const assets = store.latestArtifact<AssetPlan>(projectId, "assets");
  const beat = board?.data.beats.find((b) => b.id === beatId);
  const item = assets?.data.beats.find((b) => b.beatId === beatId);
  if (!media || !board || !beat || !assets || !item || !["image", "footage"].includes(beat.visual.kind)) {
    throw new StageError("Cần một beat hình ảnh đã tạo tài nguyên.");
  }
  const verify = () => {
    generated?.signal.throwIfAborted();
    if (version !== assets.id || assets.basedOn.storyboard !== board.id ||
        store.latestArtifact(projectId, "assets")?.id !== version ||
        store.latestArtifact(projectId, "storyboard")?.id !== board.id ||
        store.jobs({ projectId, active: true }).some((j) => j.stage === "assets" && j.id !== generated?.jobId)) {
      throw new ConflictError("Tài nguyên đang thay đổi. Hãy tải lại dự án trước khi thay hình.");
    }
  };
  verify();
  if (!file.size || file.size > 100 * 1024 * 1024) throw new StageError("Chọn tệp từ 1 byte đến 100 MB.");
  const bytes = Buffer.from(await file.arrayBuffer());
  const image = bytes.subarray(0, 3).equals(Buffer.from([255,216,255])) ||
    bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  const video = bytes.toString("ascii", 4, 8) === "ftyp";
  if (generated && !image) throw new StageError("Công cụ tạo ảnh phải trả về JPEG hoặc PNG.");
  if (!image && !video) throw new StageError("Chỉ hỗ trợ ảnh JPEG, PNG và video MP4.");
  const id = randomUUID();
  const base = path.join(storage.projectDir(channel, project, "footage"), id);
  const original = base + ".upload" + (image ? (bytes[0] === 255 ? ".jpg" : ".png") : ".mp4");
  const output = base + (image ? ".jpg" : ".mp4");
  try {
    await fs.promises.writeFile(original, bytes);
    if (image) await media.shrinkImage(original, output, 2560);
    else await media.shrinkVideo(original, output, { maxHeight: 1080, startSeconds: 0, maxSeconds: (item.voice?.seconds ?? 5) + 2 });
    const info = await media.probe(output);
    if (!info.hasVideo || (!image && !info.seconds)) throw new StageError("Tệp không có hình.");
    const visual: VisualPick = {
      generation: generated?.generation,
      kind: image ? "image" : "video", path: storage.relative(output), seconds: image ? 0 : info.seconds,
      width: info.width, height: info.height, provider: "upload", sourceId: id, sourceUrl: "",
      license: "", attribution: "", title: file.name.slice(0, 200),
      query: [beat.visual.query, kit.searchKeywords].filter(Boolean).join(" ").trim(),
    };
    return studio.db.tx(() => {
      verify();
      item.visual = visual;
      item.problems = item.problems.filter((problem) => problem.startsWith("Không tạo được giọng đọc"));
      return store.addArtifact({
        projectId, kind: "assets", runId: generated?.runId, author: generated ? "stage" : "user", data: assets.data, basedOn: { storyboard: board.id },
        findings: assets.data.beats.flatMap((b) => b.problems.map((message) =>
          ({ level: "warn" as const, code: "assets.beat", message: b.beatId + ": " + message }))),
      });
    });
  } catch (error) {
    fs.rmSync(output, { force: true });
    if (error instanceof ConflictError || error instanceof StageError) throw error;
    throw new StageError("Không xử lý được tệp. Hãy kiểm tra định dạng và thử lại.");
  } finally {
    for (const tmp of [original, output + ".tmp.jpg", output + ".tmp.mp4"]) fs.rmSync(tmp, { force: true });
  }
}

/** Decode before accepting an inbox answer so a corrupt upload can be retried. */
export async function normalizePicture(studio: Studio, file: File, folder: string) {
  if (!studio.tools.media || file.size < 1 || file.size > 20 * 1024 * 1024) throw new StageError("Chọn ảnh JPEG hoặc PNG tối đa 20 MB.");
  const bytes = Buffer.from(await file.arrayBuffer());
  const ext = bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255])) ? ".jpg" :
    bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? ".png" : "";
  if (!ext) throw new StageError("Chỉ nhận ảnh JPEG hoặc PNG.");
  const target = path.join(folder, randomUUID() + ".jpg");
  const original = target + ".original" + ext;
  try {
    await fs.promises.writeFile(original, bytes);
    await studio.tools.media.shrinkImage(original, target, 2560);
    return target;
  } catch {
    throw new StageError("Không đọc được ảnh. Hãy chọn tệp khác.");
  } finally {
    fs.rmSync(original, { force: true });
    fs.rmSync(target + ".tmp.jpg", { force: true });
  }
}

export async function answerPicture(studio: Studio, id: string, file: File) {
  const inbox = studio.llm.inbox;
  if (!inbox.pending().some((item) => item.id === id && item.output === "image")) throw new StageError("Không có yêu cầu ảnh đang chờ.");
  const image = await normalizePicture(studio, file, studio.storage.inboxDir);
  try {
    if (!inbox.answerImage(id, await fs.promises.readFile(image))) throw new StageError("Yêu cầu ảnh đã đóng.");
  } finally {
    fs.rmSync(image, { force: true });
  }
}
