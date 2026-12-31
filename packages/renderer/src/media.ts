import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { inflateSync } from "node:zlib";
import type { Finding, MediaInfo, MediaTools, Timeline } from "@studio/core";

const require = createRequire(import.meta.url);

/**
 * Finds ffmpeg and ffprobe. Order: FFMPEG_PATH / FFPROBE_PATH, then the
 * binaries that ship inside Remotion's platform package, then the system PATH.
 *
 * Remotion's build is a reduced one. Everything in this file sticks to what it
 * has: no pipe output, no rawvideo muxer, no blackdetect or volumedetect filter.
 */
export function findBinary(name: "ffmpeg" | "ffprobe"): string {
  const fromEnv = process.env[`${name.toUpperCase()}_PATH`];
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  const exe = process.platform === "win32" ? `${name}.exe` : name;
  try {
    const rendererDir = path.dirname(require.resolve("@remotion/renderer/package.json"));
    for (const root of [path.resolve(rendererDir, ".."), path.resolve(rendererDir, "node_modules", "@remotion")]) {
      if (!fs.existsSync(root)) continue;
      for (const entry of fs.readdirSync(root)) {
        const candidate = path.join(root, entry, exe);
        if (entry.startsWith("compositor-") && fs.existsSync(candidate)) return candidate;
      }
    }
  } catch {
    // fall through to PATH
  }
  return name;
}

function run(file: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    // The bundled binaries load their libraries from their own folder.
    const cwd = path.isAbsolute(file) ? path.dirname(file) : undefined;
    execFile(file, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, cwd }, (error, stdout, stderr) => {
      if (error && (error as NodeJS.ErrnoException).code === "ENOENT") reject(new Error(`Không tìm thấy ${path.basename(file)}. Cài ffmpeg hoặc đặt FFMPEG_PATH và FFPROBE_PATH.`));
      else if (error) {
        // The first line names the cause, the last one the consequence.
        const lines = stderr.trim().split("\n").map((line) => line.trim()).filter(Boolean);
        reject(new Error(`${path.basename(file)} lỗi: ${[...new Set([lines[0], lines.at(-1)])].filter(Boolean).join(" … ").slice(0, 400) || error.message}`));
      }
      else resolve({ stdout, stderr });
    });
  });
}

/** Decodes an 8-bit grayscale, non-interlaced PNG to its pixel values. */
export function decodeGrayPng(png: Buffer): Uint8Array {
  let offset = 8;
  let width = 0;
  let height = 0;
  const data: Buffer[] = [];
  while (offset < png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.toString("latin1", offset + 4, offset + 8);
    const body = png.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      if (body[8] !== 8 || body[9] !== 0 || body[12] !== 0) throw new Error("Chỉ đọc được PNG xám 8 bit không xen kẽ.");
    } else if (type === "IDAT") data.push(body);
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(data));
  const pixels = new Uint8Array(width * height);
  const stride = width + 1;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * stride]!;
    for (let x = 0; x < width; x += 1) {
      const value = raw[y * stride + 1 + x]!;
      const left = x > 0 ? pixels[y * width + x - 1]! : 0;
      const up = y > 0 ? pixels[(y - 1) * width + x]! : 0;
      const upLeft = x > 0 && y > 0 ? pixels[(y - 1) * width + x - 1]! : 0;
      let predicted = 0;
      if (filter === 1) predicted = left;
      else if (filter === 2) predicted = up;
      else if (filter === 3) predicted = (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        predicted = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      }
      pixels[y * width + x] = (value + predicted) & 0xff;
    }
  }
  return pixels;
}

/** Mean and spread of brightness (0-255) of a frame's pixels. */
export function frameStats(pixels: Uint8Array): { mean: number; deviation: number } {
  if (!pixels.length) return { mean: 0, deviation: 0 };
  let sum = 0;
  for (const value of pixels) sum += value;
  const mean = sum / pixels.length;
  let squares = 0;
  for (const value of pixels) squares += (value - mean) ** 2;
  return { mean, deviation: Math.sqrt(squares / pixels.length) };
}

/** Parses `silencedetect` output into [start, end] pairs in seconds. */
export function parseSilences(stderr: string, totalSeconds: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let open: number | null = null;
  for (const line of stderr.split("\n")) {
    const start = /silence_start:\s*(-?[\d.]+)/.exec(line);
    const end = /silence_end:\s*([\d.]+)/.exec(line);
    if (start) open = Math.max(0, Number(start[1]));
    if (end && open !== null) {
      out.push([open, Number(end[1])]);
      open = null;
    }
  }
  if (open !== null) out.push([open, totalSeconds]);
  return out;
}

/** Most clips looked at when reviewing a render. */
const MAX_SAMPLES = 24;

export class FfmpegMedia implements MediaTools {
  private readonly ffmpeg = findBinary("ffmpeg");
  private readonly ffprobe = findBinary("ffprobe");

  async changeTempo(source: string, file: string, speed: number): Promise<void> {
    await run(this.ffmpeg, ["-y", "-v", "error", "-i", source, "-af", "atempo=" + speed, file]);
  }

  async probe(file: string): Promise<MediaInfo> {
    const { stdout } = await run(this.ffprobe, ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file]);
    const data = JSON.parse(stdout) as { format?: { duration?: string }; streams?: Array<{ codec_type?: string; width?: number; height?: number; duration?: string }> };
    const streams = data.streams ?? [];
    const video = streams.find((stream) => stream.codec_type === "video");
    const durations = [data.format?.duration, ...streams.map((stream) => stream.duration)].map(Number).filter((value) => Number.isFinite(value) && value > 0);
    return {
      seconds: durations.length ? Math.max(...durations) : 0,
      width: video?.width ?? 0,
      height: video?.height ?? 0,
      hasVideo: Boolean(video),
      hasAudio: streams.some((stream) => stream.codec_type === "audio"),
    };
  }

  async shrinkImage(source: string, target: string, maxSide: number): Promise<void> {
    const temp = `${target}.tmp.jpg`;
    // Shrink only: "min(1,...)" keeps small images at their own size. Even dimensions suit every encoder.
    const scale = `scale='trunc(iw*min(1,${maxSide}/max(iw,ih))/2)*2':'trunc(ih*min(1,${maxSide}/max(iw,ih))/2)*2'`;
    // The pixel format is forced because the JPEG encoder rejects sources with alpha, palettes or CMYK.
    await run(this.ffmpeg, ["-y", "-v", "error", "-i", source, "-frames:v", "1", "-vf", scale, "-pix_fmt", "yuvj420p", "-q:v", "3", temp]);
    fs.renameSync(temp, target);
  }

  async shrinkVideo(source: string, target: string, options: { maxHeight: number; maxSeconds: number; startSeconds: number }): Promise<void> {
    const temp = `${target}.tmp.mp4`;
    const scale = `scale='trunc(iw*min(1,${options.maxHeight}/ih)/2)*2':'trunc(ih*min(1,${options.maxHeight}/ih)/2)*2'`;
    await run(this.ffmpeg, [
      "-y", "-v", "error", "-ss", options.startSeconds.toFixed(2), "-i", source, "-t", options.maxSeconds.toFixed(2), "-an",
      // "-r" rather than the fps filter, which Remotion's build does not include.
      "-vf", scale, "-r", "30", "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p", "-movflags", "+faststart", temp,
    ]);
    fs.renameSync(temp, target);
  }

  /** Brightness statistics of the frame at `second`. */
  private async sampleFrame(file: string, second: number): Promise<{ mean: number; deviation: number }> {
    const temp = path.join(os.tmpdir(), `studio-frame-${process.pid}-${Math.round(second * 1000)}.png`);
    try {
      await run(this.ffmpeg, ["-y", "-v", "error", "-ss", second.toFixed(2), "-i", file, "-frames:v", "1", "-vf", "scale=32:18", "-pix_fmt", "gray", temp]);
      return frameStats(decodeGrayPng(fs.readFileSync(temp)));
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }

  /**
   * Checks a finished render the way a person would on first viewing: is it the
   * right size and length, is there picture all the way through, is there sound
   * where someone should be speaking.
   */
  async reviewRender(file: string, timeline: Timeline): Promise<Finding[]> {
    const findings: Finding[] = [];
    const info = await this.probe(file);
    const expected = timeline.durationFrames / timeline.fps;

    if (!info.hasVideo) findings.push({ level: "error", code: "render.video", message: "File không có luồng hình." });
    if (info.width !== timeline.width || info.height !== timeline.height) {
      findings.push({ level: "error", code: "render.size", message: `Kích thước ${info.width}x${info.height}, cần ${timeline.width}x${timeline.height}.` });
    }
    if (Math.abs(info.seconds - expected) > 0.5) {
      findings.push({ level: "error", code: "render.duration", message: `Video dài ${info.seconds.toFixed(1)} giây, timeline dài ${expected.toFixed(1)} giây.` });
    }

    // One sample in the middle of clips spread over the whole video.
    const step = Math.max(1, Math.ceil(timeline.clips.length / MAX_SAMPLES));
    const dark: string[] = [];
    for (let index = 0; index < timeline.clips.length; index += step) {
      const clip = timeline.clips[index]!;
      const second = Math.min((clip.startFrame + clip.durationFrames / 2) / timeline.fps, Math.max(0, info.seconds - 0.1));
      const stats = await this.sampleFrame(file, second);
      if (stats.mean < 6 && stats.deviation < 4) dark.push(`${clip.beatId} (${second.toFixed(1)}s)`);
    }
    if (dark.length) findings.push({ level: "error", code: "render.black", message: `Khung hình đen ở: ${dark.join(", ")}.` });

    const speaks = timeline.clips.some((clip) => clip.voice);
    if (speaks && !info.hasAudio) {
      findings.push({ level: "error", code: "render.audio", message: "Video có lời thoại nhưng file không có luồng tiếng." });
    } else if (speaks) {
      const { stderr } = await run(this.ffmpeg, ["-hide_banner", "-nostats", "-i", file, "-vn", "-af", "silencedetect=noise=-50dB:d=0.4", "-f", "null", "-"]);
      const silences = parseSilences(stderr, info.seconds);
      const mute = timeline.clips.filter((clip) => {
        if (!clip.voice || clip.voice.durationFrames < timeline.fps * 0.6) return false;
        const from = clip.startFrame / timeline.fps;
        const to = (clip.startFrame + clip.voice.durationFrames) / timeline.fps;
        // Silent for nearly the whole time the voice should be heard.
        return silences.some(([start, end]) => start <= from + 0.2 && end >= to - 0.2);
      });
      if (mute.length) findings.push({ level: "error", code: "render.silent", message: `Không nghe thấy lời thoại ở: ${mute.map((clip) => clip.beatId).join(", ")}.` });
    }

    if (!findings.length) {
      findings.push({ level: "info", code: "render.ok", message: `Đã kiểm tra: ${info.width}x${info.height}, ${info.seconds.toFixed(1)} giây, có hình ở các beat được lấy mẫu${speaks ? ", có tiếng ở mọi beat có lời" : ""}.` });
    }
    return findings;
  }
}
