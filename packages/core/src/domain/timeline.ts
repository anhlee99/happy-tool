import type { Finding } from "./common.ts";
import { frameSize } from "./common.ts";
import type { Beat, Storyboard } from "./storyboard.ts";
import { SILENT_BEAT_SECONDS } from "./storyboard.ts";
import type { StyleKit } from "./styleKit.ts";
import { chunkForCaptions } from "../util/text.ts";

// ---------- Assets gathered for a storyboard ----------

export interface VoiceTake {
  /** Workspace-relative path of the audio file. */
  path: string;
  seconds: number;
  provider: string;
  voice: string;
  /** Hash of text + voice settings, to reuse the take when nothing changed. */
  key: string;
}

export interface VisualPick {
  generation?: { provider: string; promptHash: string; prompt: string; references: string[] };
  kind: "video" | "image";
  /** Workspace-relative path of the downloaded file. */
  path: string;
  /** Length of a video in seconds. 0 for images. */
  seconds: number;
  width: number;
  height: number;
  provider: string;
  /** Provider's id for the item, to avoid reusing it in another beat. */
  sourceId: string;
  sourceUrl: string;
  license: string;
  attribution: string;
  /** The search that found it. */
  query: string;
  /** The source's name for the item, shown to the user for a quick sanity check. */
  title: string;
}

export interface BeatAssets {
  beatId: string;
  voice: VoiceTake | null;
  visual: VisualPick | null;
  /** Why there is no voice or visual, when one was expected. */
  problems: string[];
}

export interface AssetPlan {
  beats: BeatAssets[];
}

// ---------- Timeline: the exact input of the renderer ----------

export type ClipVisual =
  | { type: "video"; src: string; sourceSeconds: number }
  | { type: "image"; src: string }
  | { type: "title"; heading: string }
  | { type: "text"; text: string };

export interface TimelineClip {
  beatId: string;
  startFrame: number;
  durationFrames: number;
  visual: ClipVisual;
  /** Words overlaid on footage or images. Empty for title and text clips. */
  overlayText: string;
  transition: "cut" | "fade" | "slide" | "zoom";
  /** Motion applied to stills and footage. */
  camera: Beat["visual"]["camera"];
  voice: { src: string; durationFrames: number } | null;
}

export interface TimelineCaption {
  startFrame: number;
  endFrame: number;
  text: string;
}

/** Keep an ordered subset of beats. For speech, only the trailing pause is editable. */
export interface CutItem {
  beatId: string;
  holdSeconds?: number;
}

export interface Timeline {
  cut?: CutItem[];
  fps: number;
  width: number;
  height: number;
  durationFrames: number;
  kit: StyleKit;
  title: string;
  clips: TimelineClip[];
  captions: TimelineCaption[];
  music: { src: string; volume: number } | null;
  /** Credits required by asset licenses. */
  credits: string[];
}

export const FPS = 30;
/** Silence after each spoken beat, so sentences do not run into each other. */
const BREATH_SECONDS = 0.25;
/** Gap after a beat that ends in the middle of a sentence. */
const MID_SENTENCE_SECONDS = 0.06;

/**
 * Builds the timeline from the storyboard and the gathered assets. Pure and
 * deterministic: clip lengths come from the measured voice takes, so picture
 * and speech stay in step.
 */
export function buildTimeline(input: { cut?: CutItem[]; title: string; storyboard: Storyboard; assets: AssetPlan; kit: StyleKit }): { timeline: Timeline; findings: Finding[] } {
  const { storyboard, assets, kit } = input;
  const findings: Finding[] = [];
  const byBeat = new Map(assets.beats.map((item) => [item.beatId, item]));
  const { width, height } = frameSize(kit.aspect);
  const clips: TimelineClip[] = [];
  const captions: TimelineCaption[] = [];
  const credits = new Set<string>();
  const captionChars = kit.aspect === "9:16" ? 26 : 46;
  let cursor = 0;

  const ordered = input.cut ?? storyboard.beats.map(({ id }): CutItem => ({ beatId: id }));
  const source = new Map(storyboard.beats.map((b) => [b.id, b]));
  if (!ordered.length || new Set(ordered.map((b) => b.beatId)).size !== ordered.length) {
    throw new Error("Danh sách dựng phải có ít nhất một beat và không được lặp.");
  }
  for (const entry of ordered) {
    const beat = source.get(entry.beatId);
    if (!beat) throw new Error("Beat không còn tồn tại: " + entry.beatId);
    const gathered = byBeat.get(beat.id);
    const voice = gathered?.voice ?? null;
    if (beat.text && !voice) {
      findings.push({ level: "error", code: "timeline.voice", message: `Beat ${beat.id} có lời thoại nhưng chưa có giọng đọc.` });
    }
    const speechSeconds = voice ? voice.seconds : 0;
    // A beat that stops mid-sentence flows straight into the next one.
    const gap = /[.!?…]["”’)]*$/.test(beat.text.trim()) ? BREATH_SECONDS : MID_SENTENCE_SECONDS;
    const seconds = speechSeconds + (entry.holdSeconds ?? (speechSeconds > 0 ? gap : SILENT_BEAT_SECONDS));
    const durationFrames = Math.max(1, Math.round(seconds * FPS));
    const voiceFrames = Math.round(speechSeconds * FPS);

    const pick = gathered?.visual ?? null;
    let visual: ClipVisual;
    /** True when the clip is a card of words, which captions would repeat or compete with. */
    const kind = beat.visual.kind;
    if (kind === "title") {
      visual = { type: "title", heading: beat.onScreenText || input.title };
    } else if (kind === "text") {
      visual = { type: "text", text: beat.onScreenText || beat.text || input.title };
      // A text card is itself the reading matter: captions under it compete with it.
    } else if (pick) {
      visual = pick.kind === "video" ? { type: "video", src: pick.path, sourceSeconds: pick.seconds } : { type: "image", src: pick.path };
      if (pick.attribution) credits.add(pick.attribution);
    } else {
      // No footage found: fall back to words on the channel backdrop, never to a black frame.
      // The words are what the viewer hears, never the visual description, which is a note to the crew.
      visual = { type: "text", text: beat.onScreenText || beat.text || input.title };
      findings.push({ level: "warn", code: "timeline.fallback", message: `Beat ${beat.id} không có footage, dùng nền chữ của kênh thay thế.` });
    }

    const transition = beat.transition === "default" ? kit.motion.transition : beat.transition;
    clips.push({
      beatId: beat.id,
      startFrame: cursor,
      durationFrames,
      visual,
      overlayText: visual.type === "video" || visual.type === "image" ? beat.onScreenText : "",
      transition: clips.length === 0 ? "cut" : transition,
      camera: beat.visual.camera,
      voice: voice ? { src: voice.path, durationFrames: voiceFrames } : null,
    });

    if (kit.captions.enabled && beat.text && voiceFrames > 0 && visual.type !== "text" && visual.type !== "title") {
      const chunks = chunkForCaptions(beat.text, captionChars);
      const totalChars = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
      let start = cursor;
      let consumed = 0;
      chunks.forEach((chunk, index) => {
        consumed += chunk.length;
        const end = index === chunks.length - 1 ? cursor + voiceFrames : cursor + Math.round((consumed / totalChars) * voiceFrames);
        if (end > start) captions.push({ startFrame: start, endFrame: end, text: kit.captions.uppercase ? chunk.toUpperCase() : chunk });
        start = end;
      });
    }
    cursor += durationFrames;
  }

  const timeline: Timeline = {
    ...(input.cut ? { cut: input.cut } : {}),
    fps: FPS,
    width,
    height,
    durationFrames: cursor,
    kit,
    title: input.title,
    clips,
    captions,
    music: kit.music.path ? { src: kit.music.path, volume: kit.music.volume } : null,
    credits: [...credits],
  };
  findings.push({ level: "info", code: "timeline.summary", message: `${clips.length} clip, ${(cursor / FPS).toFixed(1)} giây, ${captions.length} dòng phụ đề.` });
  return { timeline, findings };
}
