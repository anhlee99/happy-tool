import type { TranscriptMetrics } from "./blueprint.ts";
import { countWords, formatSeconds, splitSentences } from "../util/text.ts";

export interface Segment {
  /** Seconds from the start of the video. -1 when the transcript has no timing. */
  start: number;
  duration: number;
  text: string;
}

const CLOCK = String.raw`(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?`;
const CUE = new RegExp(String.raw`^${CLOCK}\s*-->\s*${CLOCK}`);
const LEADING_STAMP = new RegExp(String.raw`^\[?\(?${CLOCK}\)?\]?\s*[-–:|]?\s*(.*)$`);

function seconds(h: string | undefined, m: string | undefined, s: string | undefined, ms: string | undefined): number {
  return Number(h ?? 0) * 3600 + Number(m ?? 0) * 60 + Number(s ?? 0) + Number((ms ?? "0").padEnd(3, "0")) / 1000;
}

/**
 * Reads a pasted transcript in any common form: SRT, WebVTT, YouTube's
 * "timestamp line, then text line" copy format, "[mm:ss] text" lines, or plain
 * prose. Untimed text becomes one segment with start = -1.
 */
export function parseTranscript(raw: string): Segment[] {
  const lines = raw.replace(/\r\n?/g, "\n").replace(/^\uFEFF/, "").split("\n").map((line) => line.trim());
  const segments: Segment[] = [];
  const untimed: string[] = [];
  let open: Segment | null = null;

  const push = () => {
    if (open && open.text) segments.push(open);
    open = null;
  };

  for (const line of lines) {
    if (!line || line === "WEBVTT" || /^\d+$/.test(line) || /^(NOTE|Kind:|Language:)/.test(line)) {
      if (!line) push();
      continue;
    }
    const cue = CUE.exec(line);
    if (cue) {
      push();
      const start = seconds(cue[1], cue[2], cue[3], cue[4]);
      open = { start, duration: Math.max(0, seconds(cue[5], cue[6], cue[7], cue[8]) - start), text: "" };
      continue;
    }
    const stamped = LEADING_STAMP.exec(line);
    if (stamped) {
      push();
      open = { start: seconds(stamped[1], stamped[2], stamped[3], stamped[4]), duration: 0, text: (stamped[5] ?? "").trim() };
      continue;
    }
    const clean = line.replace(/<[^>]+>/g, "").trim();
    if (!clean) continue;
    if (open) open.text = open.text ? `${open.text} ${clean}` : clean;
    else untimed.push(clean);
  }
  push();

  if (!segments.length) {
    const text = untimed.join(" ").trim();
    return text ? [{ start: -1, duration: 0, text }] : [];
  }
  // Fill in durations that the format did not give, from the next segment's start.
  segments.forEach((segment, index) => {
    const next = segments[index + 1];
    if (segment.duration === 0 && next) segment.duration = Math.max(0, next.start - segment.start);
  });
  return segments;
}

export function transcriptText(segments: Segment[]): string {
  return segments.map((segment) => segment.text).join(" ").replace(/\s+/g, " ").trim();
}

/** Renders the transcript for a prompt, with a timestamp roughly every `everySec` seconds. */
export function transcriptForPrompt(segments: Segment[], everySec = 20): string {
  if (!segments.length) return "";
  if (segments[0]!.start < 0) return transcriptText(segments);
  const lines: string[] = [];
  let current = "";
  let stampedAt = -Infinity;
  for (const segment of segments) {
    if (segment.start - stampedAt >= everySec) {
      if (current) lines.push(current);
      current = `[${formatSeconds(segment.start)}] ${segment.text}`;
      stampedAt = segment.start;
    } else {
      current += ` ${segment.text}`;
    }
  }
  if (current) lines.push(current);
  return lines.join("\n");
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Measures what can be measured, so the model interprets numbers instead of guessing them. */
export function measureTranscript(segments: Segment[], knownDurationSec = 0): TranscriptMetrics {
  const text = transcriptText(segments);
  const words = countWords(text);
  const timed = segments.length > 0 && segments[0]!.start >= 0;
  const last = segments[segments.length - 1];
  let spanSec = timed && last ? last.start + last.duration - segments[0]!.start : 0;
  // Formats with start times only give no length for the last segment: assume it is spoken at the average rate.
  if (timed && last && last.duration === 0 && spanSec > 0) {
    const earlierWords = words - countWords(last.text);
    if (earlierWords > 0) spanSec += countWords(last.text) * (spanSec / earlierWords);
  }
  const durationSec = knownDurationSec > 0 ? knownDurationSec : spanSec;
  const sentences = splitSentences(text);
  const round = (value: number) => Math.round(value * 10) / 10;

  let opening = "";
  if (timed) {
    opening = segments.filter((segment) => segment.start < segments[0]!.start + 15).map((segment) => segment.text).join(" ");
  } else {
    opening = sentences.slice(0, 3).join(" ");
  }
  return {
    durationSec: Math.round(durationSec),
    words,
    wordsPerMinute: spanSec > 0 ? Math.round(words / (spanSec / 60)) : 0,
    sentences: sentences.length,
    wordsPerSentence: sentences.length ? round(words / sentences.length) : 0,
    questionShare: sentences.length ? round(sentences.filter((sentence) => sentence.includes("?")).length / sentences.length) : 0,
    opening: opening.slice(0, 400),
    medianSegmentSec: timed ? round(median(segments.map((segment) => segment.duration).filter((value) => value > 0))) : 0,
  };
}
