import fs from "node:fs";
import path from "node:path";
import { downloadFile, type Reference, type ReferenceSource, type TranscriptSegment } from "@studio/core";

/** Extracts the 11-character video id from the usual YouTube URL forms. */
export function youtubeId(url: string): string | null {
  try {
    const parsed = new URL(url.trim());
    if (!["https:", "http:"].includes(parsed.protocol)) return null;
    const host = parsed.hostname.replace(/^(www\.|m\.|music\.)/, "");
    let id: string | null = null;
    if (host === "youtu.be") id = parsed.pathname.slice(1).split("/")[0] ?? null;
    else if (host === "youtube.com" || host === "youtube-nocookie.com") {
      if (parsed.pathname === "/watch") id = parsed.searchParams.get("v");
      else id = /^\/(?:shorts|embed|live|v)\/([^/?]+)/.exec(parsed.pathname)?.[1] ?? null;
    }
    return id && /^[\w-]{11}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

interface Json3 {
  events?: Array<{ tStartMs?: number; dDurationMs?: number; segs?: Array<{ utf8?: string }> }>;
}

/** Converts YouTube's "json3" caption format to segments. */
export function parseJson3(data: Json3): TranscriptSegment[] {
  const segments: TranscriptSegment[] = [];
  for (const event of data.events ?? []) {
    const text = (event.segs ?? []).map((seg) => seg.utf8 ?? "").join("").replace(/\s+/g, " ").trim();
    if (!text) continue;
    segments.push({ start: (event.tStartMs ?? 0) / 1000, duration: (event.dDurationMs ?? 0) / 1000, text });
  }
  return segments;
}

interface CaptionTrack {
  base_url: string;
  language_code: string;
  kind?: string;
}

/** Prefers captions in the wanted language, and human-written over auto-generated. */
export function pickCaptionTrack(tracks: CaptionTrack[], language: string): CaptionTrack | null {
  if (!tracks.length) return null;
  const wanted = language.toLowerCase();
  const score = (track: CaptionTrack) => {
    const code = track.language_code.toLowerCase();
    const matches = code.split("-")[0] === wanted.split("-")[0];
    return (matches ? 4 : 0) + (track.kind === "asr" ? 0 : 2) + Number(code === wanted);
  };
  return [...tracks].sort((a, b) => score(b) - score(a))[0]!;
}

/**
 * YouTube: title, description, captions, and four still frames (the thumbnail
 * plus the three stills YouTube generates at about 25%, 50% and 75%).
 *
 * Uses YouTube's own player API through youtubei.js. That API is unofficial and
 * changes; when it fails, the extract stage asks the user to paste the transcript.
 */
export class YoutubeReference implements ReferenceSource {
  readonly id = "youtube";

  canHandle(url: string): boolean {
    return youtubeId(url) !== null;
  }

  async fetch(url: string, options: { workDir: string; language: string; signal?: AbortSignal }): Promise<Reference> {
    options.signal?.throwIfAborted();
    const id = youtubeId(url);
    if (!id) throw new Error("Link YouTube không hợp lệ.");
    const { Innertube, Utils } = await import("youtubei.js");
    const youtube = await Innertube.create({ lang: options.language, retrieve_player: false, fetch: (url, init) => Utils.Platform.shim.fetch(url, { ...init, signal: options.signal ?? init?.signal }) });
    const info = await youtube.getBasicInfo(id);
    const basic = info.basic_info;
    if (!basic.title && info.playability_status?.reason) throw new Error(info.playability_status.reason);

    const tracks = (info.captions?.caption_tracks ?? []) as unknown as CaptionTrack[];
    const track = pickCaptionTrack(tracks, options.language);
    let segments: TranscriptSegment[] = [];
    if (track) {
      try {
        const captionUrl = new URL(track.base_url);
        captionUrl.searchParams.set("fmt", "json3");
        const response = await fetch(captionUrl, { signal: options.signal });
        if (response.ok) segments = parseJson3((await response.json()) as Json3);
      } catch {
        // A missing caption track must not discard metadata and frames when text was pasted.
        options.signal?.throwIfAborted();
      }
    }

    const frames: string[] = [];
    fs.mkdirSync(options.workDir, { recursive: true });
    for (const name of ["maxresdefault", "hqdefault", "1", "2", "3"]) {
      if (name === "hqdefault" && frames.length) continue;
      const file = path.join(options.workDir, `${name}.jpg`);
      try {
        await downloadFile(`https://i.ytimg.com/vi/${id}/${name}.jpg`, file, { signal: options.signal, maxBytes: 5 * 1024 * 1024 });
        frames.push(file);
      } catch {
        options.signal?.throwIfAborted();
        // Stills are a bonus. Not every video has every size.
      }
    }

    return {
      url: `https://www.youtube.com/watch?v=${id}`,
      title: basic.title ?? "",
      author: basic.author ?? "",
      durationSec: basic.duration ?? 0,
      description: basic.short_description ?? "",
      language: track?.language_code ?? "",
      segments,
      frames,
    };
  }
}
