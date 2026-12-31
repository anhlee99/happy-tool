import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { hashText } from "../../db/store.ts";
import {
  type AssetPlan, type Beat, type BeatAssets, beatSeconds, countWords, type Finding, type Storyboard, type VisualPick, type VoiceTake,
} from "../../domain/index.ts";
import type { Studio } from "../../studio.ts";
import type { FootageCandidate, FootageProvider } from "../../tools/types.ts";
import { downloadFile, mapLimit } from "../../util/download.ts";
import { loadProject, type ProjectContext } from "../context.ts";
import { illustrate } from "../illustrate.ts";
import { chooseVisual } from "../pick.ts";
import { rankCandidates, searchVariants } from "../footageRank.ts";
import { type JobHandle, type Stage, StageError } from "../types.ts";
import { availableFootage } from "./storyboard.ts";

const params = z.object({
  projectId: z.string().min(1),
  illustration: z.object({ beatId: z.string().min(1), version: z.string().min(1) }).optional(),
  reviewVisuals: z.boolean().default(false),
  /** Find new stock while preserving uploads unless a specific beat is selected. */
  refreshVisuals: z.boolean().default(false),
  /** Limit the refresh to these beats. Empty means all. */
  beatIds: z.array(z.string()).default([]),
});

const SEARCH_LIMIT = 8;
/** Longer side of stored stills. Above the frame size, to leave room for slow zooms. */
const WORKING_IMAGE_SIDE = 2560;
const WORKING_VIDEO_HEIGHT = 1080;
/** Extra footage kept beyond the beat's length, for transitions and later re-timing. */
const CLIP_MARGIN_SECONDS = 2;
/** Prefer clips at least this long, so a clip is not looped many times within a beat. */
const MIN_CLIP_SECONDS = 3;

function orientationOf(aspect: string): "landscape" | "portrait" | "square" {
  return aspect === "9:16" ? "portrait" : aspect === "1:1" ? "square" : "landscape";
}

function beatVoice({ kit }: ProjectContext, beat: Beat) {
  return kit.characters.find((item) => item.name.toLowerCase() === beat.speaker.toLowerCase())?.voice || kit.voice.voice;
}

async function makeVoice(studio: Studio, context: ProjectContext, beat: Beat, previous: VoiceTake | null, dir: string, signal: AbortSignal): Promise<VoiceTake | null> {
  if (!beat.text.trim()) return null;
  const { kit } = context;
  const providerId = kit.voice.provider || studio.config.tts.provider;
  const voice = beatVoice(context, beat);
  const speed = kit.voice.speed || 1;
  const model = providerId === "sherpa" ? studio.config.tts.sherpaModel : voice || studio.tools.tts.get(providerId).defaultVoice || "";
  const key = hashText([providerId, model, voice, speed, beat.text].join("|"));
  if (previous && previous.key === key && studio.storage.exists(previous.path)) return previous;

  const result = await studio.tools.tts.get(providerId).synthesize({ text: beat.text, voice, speed, outBase: path.join(dir, `${beat.id}-${key}`), signal });
  return { path: studio.storage.relative(result.file), seconds: result.seconds, provider: providerId, voice: result.voice, key };
}

async function findVisual(
  studio: Studio, context: ProjectContext, beat: Beat, dir: string, providers: FootageProvider[], taken: Set<string>, signal: AbortSignal, review: boolean,
): Promise<{ pick: VisualPick | null; problem: string }> {
  const { kit } = context;
  const query = [beat.visual.query, kit.searchKeywords].filter(Boolean).join(" ").trim();
  const orientation = orientationOf(kit.aspect);
  const needSeconds = beatSeconds(beat, context.wordsPerMinute);
  const kinds: Array<"video" | "image"> = beat.visual.kind === "image" ? ["image"] : ["video", "image"];
  const errors: string[] = [];

  for (const kind of kinds) {
    for (const provider of providers) {
      if (!provider.kinds.includes(kind)) continue;
      // Try the full search first, then shorter ones, and stop at the first that yields something usable.
      let ranked: FootageCandidate[] = [];
      for (const variant of searchVariants(query)) {
        try {
          const candidates = await provider.search({ query: variant, kind, orientation, minSeconds: MIN_CLIP_SECONDS, limit: SEARCH_LIMIT, signal });
          // Relevance is always judged against the full search, not the shortened one.
          ranked = rankCandidates(candidates, { query, orientation, needSeconds, taken });
        } catch (error) {
          if (signal.aborted) throw error;
          errors.push(`${provider.id}: ${error instanceof Error ? error.message : String(error)}`);
          break;
        }
        if (ranked.length) break;
      }

      if (review && ranked.length) {
        const decision = await chooseVisual(studio, context, beat, ranked.slice(0, SEARCH_LIMIT), signal);
        if (!decision.candidate) return { pick: null, problem: "Không chọn hình: " + decision.reason };
        ranked = [decision.candidate];
      }
      for (const candidate of ranked.slice(0, 3)) {
        const id = `${candidate.provider}:${candidate.sourceId}`;
        // Reserve before the download so a parallel beat cannot choose the same item.
        if (taken.has(id)) continue;
        taken.add(id);
        const { media } = studio.tools;
        const stem = path.join(dir, `${beat.id}-${candidate.provider}-${hashText(candidate.sourceId)}`);
        const original = `${stem}.orig${candidate.extension}`;
        // With media tools, every picture is stored in one working format and size.
        const file = media ? `${stem}${kind === "video" ? ".mp4" : ".jpg"}` : `${stem}${candidate.extension}`;
        try {
          let { width, height, seconds } = candidate;
          if (!fs.existsSync(file)) {
            await downloadFile(candidate.url, original, { signal });
            if (!media) fs.renameSync(original, file);
            else if (kind === "image") await media.shrinkImage(original, file, WORKING_IMAGE_SIDE);
            else {
              const source = await media.probe(original);
              if (!source.hasVideo || source.seconds <= 0) throw new Error("file không có hình");
              const keep = needSeconds + CLIP_MARGIN_SECONDS;
              // Long videos often open with a title card: take the clip from further in.
              const startSeconds = source.seconds >= keep * 3 ? source.seconds * 0.15 : 0;
              await media.shrinkVideo(original, file, { maxHeight: WORKING_VIDEO_HEIGHT, maxSeconds: keep, startSeconds });
            }
            fs.rmSync(original, { force: true });
          }
          if (media) {
            const info = await media.probe(file);
            width = info.width || width;
            height = info.height || height;
            seconds = kind === "video" ? info.seconds : 0;
            if (kind === "video" && (!info.hasVideo || seconds <= 0)) throw new Error("file không có hình");
          }
          return {
            pick: {
              kind, path: studio.storage.relative(file), seconds, width, height, provider: candidate.provider, sourceId: candidate.sourceId,
              sourceUrl: candidate.pageUrl, license: candidate.license, attribution: candidate.attribution, query, title: candidate.title,
            },
            problem: "",
          };
        } catch (error) {
          if (signal.aborted) throw error;
          taken.delete(id);
          fs.rmSync(file, { force: true });
          fs.rmSync(original, { force: true });
          errors.push(`${candidate.provider}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }
  }
  return { pick: null, problem: errors.length ? `Không lấy được hình cho "${query}" (${errors.slice(0, 2).join("; ")}).` : `Không tìm thấy hình cho "${query}".` };
}

/** Enough speech to trust a measured rate. */
const CALIBRATION_MIN_SECONDS = 15;

/**
 * Records how fast the channel's voice actually speaks, so the next script is
 * written to the right length. Lines read in a character's own voice are left out.
 */
function calibratePace(studio: Studio, context: ProjectContext, beats: Beat[], voices: Map<string, VoiceTake | null>): void {
  const custom = new Set(context.kit.characters.filter((item) => item.voice).map((item) => item.name.toLowerCase()));
  let words = 0;
  let seconds = 0;
  for (const beat of beats) {
    const take = voices.get(beat.id);
    if (!take || custom.has(beat.speaker.toLowerCase())) continue;
    words += countWords(beat.text);
    seconds += take.seconds;
  }
  if (seconds < CALIBRATION_MIN_SECONDS) return;
  const wordsPerMinute = Math.round((words / seconds) * 60);
  const channel = studio.store.channel(context.channel.id);
  const current = channel.kit.voice.measured;
  if (current.key === context.voiceKey && current.wordsPerMinute === wordsPerMinute) return;
  studio.store.updateChannel(channel.id, { kit: { ...channel.kit, voice: { ...channel.kit.voice, measured: { key: context.voiceKey, wordsPerMinute } } } });
}

/**
 * Assets: storyboard -> a voice take and a picture for every beat. Work already
 * done is reused: a voice take is kept while its text and voice settings are
 * unchanged, a picture while its search query is unchanged.
 */
export const assetsStage: Stage<z.infer<typeof params>, { artifactId: string; version: number }> = {
  id: "assets",
  title: "Giọng đọc và footage",
  params,
  async run(studio: Studio, input, job: JobHandle) {
    const context = loadProject(studio, input.projectId);
    const { project, channel } = context;
    const board = studio.store.latestArtifact<Storyboard>(project.id, "storyboard");
    if (!board) throw new StageError("Chưa có storyboard. Hãy phân cảnh trước.");
    const latestScript = studio.store.latestArtifact(project.id, "script");
    if (latestScript && board.basedOn.script !== latestScript.id) throw new StageError("Kịch bản đã thay đổi. Hãy phân cảnh lại trước khi tạo tài nguyên.");
    const previous = studio.store.latestArtifact<AssetPlan>(project.id, "assets");
    if (input.illustration) {
      const { beatId, version } = input.illustration;
      const beat = board.data.beats.find((b) => b.id === beatId);
      if (!beat || !["image", "footage"].includes(beat.visual.kind) || previous?.id !== version || previous.basedOn.storyboard !== board.id) {
        throw new StageError("Cần cập nhật tài nguyên trước khi tạo ảnh.");
      }
      const result = await illustrate(studio, context, beat, version, job);
      return { artifactId: result.id, version: result.version };
    }
    const before = new Map((previous?.data.beats ?? []).map((item) => [item.beatId, item]));

    const ttsId = context.kit.voice.provider || studio.config.tts.provider;
    if (!studio.tools.tts.has(ttsId)) throw new StageError(`Chưa có công cụ giọng đọc "${ttsId}".`);
    const providers = availableFootage(studio);

    const voiceDir = studio.storage.projectDir(channel, project, "voice");
    const footageDir = studio.storage.projectDir(channel, project, "footage");
    const beats = board.data.beats;
    const provider = studio.tools.tts.get(ttsId);
    for (const beat of beats) {
      if (!beat.text.trim()) continue;
      const issue = provider.unavailableReason?.() || provider.validate?.(beat.text, context.kit.voice.speed, beatVoice(context, beat));
      if (issue) throw new StageError(`Cảnh ${beat.id} · ${issue}`);
    }
    const refresh = (beat: Beat) => input.refreshVisuals && (!input.beatIds.length || input.beatIds.includes(beat.id));

    // Pictures kept from the previous run count as taken, so new searches avoid them.
    const taken = new Set<string>();
    const kept = new Map<string, VisualPick>();
    for (const beat of beats) {
      const old = before.get(beat.id)?.visual;
      const query = [beat.visual.query, context.kit.searchKeywords].filter(Boolean).join(" ").trim();
      const keepUpload = old?.provider === "upload" && !(input.refreshVisuals && input.beatIds.includes(beat.id)) && previous?.basedOn.storyboard === board.id;
      if (old && ["image", "footage"].includes(beat.visual.kind) && (keepUpload || (!refresh(beat) && old.query === query)) && studio.storage.exists(old.path)) {
        kept.set(beat.id, old);
        taken.add(`${old.provider}:${old.sourceId}`);
      }
    }
    // On refresh, do not hand back the picture the user just rejected.
    for (const beat of beats) {
      const old = before.get(beat.id)?.visual;
      if (old && refresh(beat)) taken.add(`${old.provider}:${old.sourceId}`);
    }

    let done = 0;
    const total = beats.length * 2;
    const tick = (message: string) => {
      done += 1;
      job.progress(done / total, message);
    };

    // Voice first and one at a time: local synthesis is CPU bound and fast.
    const voices = new Map<string, VoiceTake | null>();
    const voiceProblems = new Map<string, string>();
    for (const beat of beats) {
      if (job.signal.aborted) throw job.signal.reason;
      try {
        voices.set(beat.id, await makeVoice(studio, context, beat, before.get(beat.id)?.voice ?? null, voiceDir, job.signal));
      } catch (error) {
        if (job.signal.aborted) throw error;
        voices.set(beat.id, null);
        voiceProblems.set(beat.id, `Không tạo được giọng đọc: ${error instanceof Error ? error.message : String(error)}`);
      }
      tick(`Giọng đọc ${beat.id}`);
    }
    job.signal.throwIfAborted();

    const plan = await mapLimit(beats, input.reviewVisuals ? 1 : 3, async (beat): Promise<BeatAssets> => {
      job.signal.throwIfAborted();
      const problems: string[] = [];
      const voiceProblem = voiceProblems.get(beat.id);
      if (voiceProblem) problems.push(voiceProblem);
      let visual: VisualPick | null = kept.get(beat.id) ?? null;
      const wantsPicture = beat.visual.kind === "footage" || beat.visual.kind === "image";
      if (!visual && wantsPicture) {
        if (!providers.length) problems.push("Không có nguồn footage nào dùng được. Kiểm tra FOOTAGE_PROVIDERS và API key.");
        else if (!beat.visual.query) problems.push("Beat thiếu từ khóa tìm hình.");
        else {
          const found = await findVisual(studio, context, beat, footageDir, providers, taken, job.signal, input.reviewVisuals);
          visual = found.pick;
          if (found.problem) problems.push(found.problem);
        }
        const old = before.get(beat.id)?.visual;
        if (!visual && refresh(beat) && old && studio.storage.exists(old.path)) {
          visual = old;
          problems.push("Không có hình thay thế, đã giữ hình trước.");
        }
      }
      tick(`Hình ${beat.id}`);
      return { beatId: beat.id, voice: voices.get(beat.id) ?? null, visual, problems };
    });

    const findings: Finding[] = plan.flatMap((item) => item.problems.map((message): Finding => ({ level: "warn", code: "assets.beat", message: `${item.beatId}: ${message}` })));
    const withVoice = plan.filter((item) => item.voice).length;
    const withVisual = plan.filter((item) => item.visual).length;
    const speech = plan.reduce((sum, item) => sum + (item.voice?.seconds ?? 0), 0);
    findings.push({ level: "info", code: "assets.summary", message: `${withVoice}/${beats.filter((b) => b.text).length} giọng đọc (${speech.toFixed(1)} giây), ${withVisual}/${beats.filter((b) => b.visual.kind === "footage" || b.visual.kind === "image").length} hình.` });

    job.signal.throwIfAborted();
    if (studio.store.latestArtifact(project.id, "storyboard")?.id !== board.id ||
        studio.store.latestArtifact(project.id, "assets")?.id !== previous?.id) {
      throw new StageError("Phân cảnh hoặc tài nguyên đã đổi trong lúc xử lý. Hãy cập nhật lại.");
    }
    calibratePace(studio, context, beats, voices);
    const artifact = studio.store.addArtifact<AssetPlan>({
      projectId: project.id,
      kind: "assets",
      data: { beats: plan },
      findings,
      author: "stage",
      basedOn: { storyboard: board.id },
    });
    return { artifactId: artifact.id, version: artifact.version };
  },
};
