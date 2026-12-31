import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { type AssetPlan, buildTimeline, type Finding, hasErrors, type Script, type Storyboard, type Timeline } from "../../domain/index.ts";
import { loadProject } from "../context.ts";
import { type Stage, StageError } from "../types.ts";

const params = z.object({
  projectId: z.string().min(1),
  boardId: z.string().optional(),
  cut: z.array(z.object({ beatId: z.string(), holdSeconds: z.number().min(0).max(30).optional() })).min(1).optional(),
  /** false builds the timeline only, for preview in the browser. */
  render: z.boolean().default(true),
  /** Render at half size: about twice as fast, for checking the cut before the final render. */
  draft: z.boolean().default(false),
});

export interface RenderOutput {
  /** Workspace-relative path of the video file. */
  path: string;
  seconds: number;
  width: number;
  height: number;
  bytes: number;
  draft: boolean;
  timelineId: string;
}

/**
 * Compose: storyboard + assets -> timeline -> video file. The timeline is built
 * by code alone, so the same inputs always give the same cut. After rendering,
 * the file is inspected and the findings are stored with it.
 */
export const composeStage: Stage<z.infer<typeof params>, { timelineId: string; renderId: string | null; path: string | null }> = {
  id: "compose",
  title: "Dựng phim",
  params,
  async run(studio, input, job) {
    const context = loadProject(studio, input.projectId);
    const { project, channel, kit } = context;
    const board = studio.store.latestArtifact<Storyboard>(project.id, "storyboard");
    const assets = studio.store.latestArtifact<AssetPlan>(project.id, "assets");
    if (!board) throw new StageError("Chưa có storyboard.");
    if (!assets) throw new StageError("Chưa có giọng đọc và footage. Hãy chạy bước tạo tài nguyên trước.");
    if (assets.basedOn.storyboard !== board.id) {
      throw new StageError("Storyboard đã thay đổi sau lần tạo tài nguyên gần nhất. Hãy chạy lại bước tạo tài nguyên (phần không đổi sẽ được dùng lại).");
    }
    const script = studio.store.latestArtifact<Script>(project.id, "script");

    if (script && board.basedOn.script !== script.id) throw new StageError("Kịch bản đã thay đổi. Hãy phân cảnh lại trước khi dựng.");
    const latest = studio.store.latestArtifact<Timeline>(project.id, "timeline");
    const cut = input.cut ?? (latest?.basedOn.storyboard === board.id ? latest.data.cut : undefined);
    if (input.cut) {
      const ids = new Set(board.data.beats.map((beat) => beat.id));
      if (board.id !== input.boardId || input.cut.some((entry) => !ids.delete(entry.beatId))) {
        throw new StageError("Danh sách dựng không khớp với phân cảnh. Mở lại dự án.");
      }
      if (input.cut.some((entry) => entry.holdSeconds === 0 && !board.data.beats.find((b) => b.id === entry.beatId)?.text)) {
        throw new StageError("Cảnh không lời cần có thời lượng lớn hơn 0.");
      }
    }
    const { timeline, findings } = buildTimeline({ cut, title: script?.data.title ?? project.title, storyboard: board.data, assets: assets.data, kit });
    const missing = [...timeline.clips.map((clip) => clip.voice?.src), ...timeline.clips.map((clip) => ("src" in clip.visual ? clip.visual.src : undefined)), timeline.music?.src]
      .filter((src): src is string => Boolean(src))
      .filter((src) => !studio.storage.exists(src));
    for (const src of missing) findings.push({ level: "error", code: "timeline.missing", message: `Thiếu file ${src}. Hãy chạy lại bước tạo tài nguyên.` });

    const timelineArtifact = studio.store.addArtifact<Timeline>({
      projectId: project.id, kind: "timeline", data: timeline, findings, author: "stage", basedOn: { storyboard: board.id, assets: assets.id },
    });
    if (!input.render) return { timelineId: timelineArtifact.id, renderId: null, path: null };
    if (hasErrors(findings)) {
      throw new StageError(`Chưa dựng được: ${findings.filter((finding) => finding.level === "error").map((finding) => finding.message).join(" ")}`);
    }
    if (!studio.tools.renderer) throw new StageError("Chưa có công cụ dựng video.");

    const version = (studio.store.latestArtifact(project.id, "render")?.version ?? 0) + 1;
    const outFile = path.join(studio.storage.projectDir(channel, project, "renders"), `${project.slug}-v${version}${input.draft ? "-draft" : ""}.mp4`);
    const scale = input.draft ? 0.5 : 1;
    job.progress(0.02, input.draft ? "Đang dựng bản nháp" : "Đang dựng video");
    await studio.tools.renderer.render({
      timeline,
      mediaRoot: studio.storage.root,
      outFile,
      scale,
      signal: job.signal,
      onProgress: (fraction) => job.progress(0.02 + fraction * 0.9),
    });

    job.progress(0.94, "Đang kiểm tra video");
    const review: Finding[] = [];
    let info = { seconds: timeline.durationFrames / timeline.fps, width: timeline.width, height: timeline.height };
    if (studio.tools.media) {
      // The video exists at this point: a failed inspection must not throw it away.
      try {
        info = await studio.tools.media.probe(outFile);
        review.push(...(await studio.tools.media.reviewRender(outFile, { ...timeline, width: timeline.width * scale, height: timeline.height * scale })));
      } catch (error) {
        review.push({ level: "warn", code: "render.unchecked", message: `Không kiểm tra tự động được video: ${error instanceof Error ? error.message : String(error)}` });
      }
    }
    const output: RenderOutput = {
      path: studio.storage.relative(outFile), seconds: info.seconds, width: info.width, height: info.height, bytes: fs.statSync(outFile).size, draft: input.draft, timelineId: timelineArtifact.id,
    };
    const renderArtifact = studio.store.addArtifact<RenderOutput>({
      projectId: project.id, kind: "render", data: output, findings: review, author: "stage", basedOn: { timeline: timelineArtifact.id },
    });
    return { timelineId: timelineArtifact.id, renderId: renderArtifact.id, path: output.path };
  },
};
