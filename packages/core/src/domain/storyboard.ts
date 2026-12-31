import { z } from "zod";
import { type Finding, looseEnum, numberOr, text } from "./common.ts";
import { type Script, scriptSpokenText } from "./script.ts";
import { estimateSpeechSeconds } from "./timing.ts";
import { countWords, normalizeForMatch, splitSentences } from "../util/text.ts";

export const VISUAL_KINDS = ["footage", "image", "title", "text"] as const;
export const SHOTS = ["wide", "medium", "close", "detail", "aerial", "pov"] as const;
export const CAMERA_MOVES = ["static", "push-in", "pull-out", "pan", "tilt", "tracking", "handheld"] as const;
export const TRANSITIONS = ["default", "cut", "fade", "slide", "zoom"] as const;

export const visualSchema = z.object({
  /**
   * footage: stock or generated video. image: a still. title: a full-screen
   * title card. text: animated words on the channel backdrop.
   */
  kind: looseEnum(VISUAL_KINDS, "footage"),
  /** What the viewer sees, in the script's language. */
  description: text,
  /** 2-5 English keywords for stock search. Concrete nouns, no abstractions. */
  query: text,
  /** English prompt for an image or video generator. */
  prompt: text,
  shot: looseEnum(SHOTS, "medium"),
  camera: looseEnum(CAMERA_MOVES, "static"),
});

export const beatSchema = z.object({
  id: text,
  /** The script section this beat belongs to. */
  sectionId: text,
  speaker: text,
  /** Words spoken during this beat, verbatim from the script. Empty for a silent beat. */
  text: text,
  visual: visualSchema.default({}),
  /** Words shown on screen besides captions: a keyword, a number, a title. */
  onScreenText: text,
  transition: looseEnum(TRANSITIONS, "default"),
  /** Editing note for the human reviewer. */
  note: text,
});

function numberBeats<T extends { id: string }>(beats: T[]): T[] {
  return beats.map((beat, index) => ({ ...beat, id: `b${String(index + 1).padStart(2, "0")}` }));
}

export const storyboardSchema = z.object({ beats: z.array(beatSchema).min(1) })
  .transform((board) => ({ beats: numberBeats(board.beats) }));

export type Beat = z.infer<typeof beatSchema>;
export type Storyboard = z.infer<typeof storyboardSchema>;

// ---------- Speech units ----------

/**
 * A speech unit is the smallest piece of the script a beat can be cut at: one
 * sentence, or one clause of a long sentence. The storyboard model refers to
 * units by number instead of copying their words, so it cannot alter the script.
 */
export interface SpeechUnit {
  n: number;
  sectionId: string;
  speaker: string;
  text: string;
}

const LONG_SENTENCE_WORDS = 16;
const MIN_CLAUSE_WORDS = 5;

/** Splits a long sentence at commas and similar marks into clauses of a speakable size. */
function splitClauses(sentence: string): string[] {
  if (countWords(sentence) <= LONG_SENTENCE_WORDS) return [sentence];
  const pieces = sentence.split(/(?<=[,;:–—])\s+/);
  const clauses: string[] = [];
  for (const piece of pieces) {
    const previous = clauses[clauses.length - 1];
    if (previous !== undefined && countWords(previous) < MIN_CLAUSE_WORDS) clauses[clauses.length - 1] = `${previous} ${piece}`;
    else clauses.push(piece);
  }
  const lastClause = clauses[clauses.length - 1];
  if (clauses.length > 1 && lastClause !== undefined && countWords(lastClause) < MIN_CLAUSE_WORDS) {
    clauses.splice(clauses.length - 2, 2, `${clauses[clauses.length - 2]} ${lastClause}`);
  }
  return clauses;
}

export function speechUnits(script: Script): SpeechUnit[] {
  const units: SpeechUnit[] = [];
  for (const section of script.sections) {
    for (const line of section.lines) {
      for (const sentence of splitSentences(line.text)) {
        for (const clause of splitClauses(sentence)) {
          units.push({ n: units.length + 1, sectionId: section.id, speaker: line.speaker, text: clause });
        }
      }
    }
  }
  return units;
}

// ---------- The model's plan, and turning it into a storyboard ----------

export const storyboardPlanSchema = z.object({
  beats: z.array(z.object({
    /** First and last speech unit covered by this beat. 0 for a silent beat. */
    from: numberOr(0),
    to: numberOr(0),
    visual: visualSchema.default({}),
    onScreenText: text,
    transition: looseEnum(TRANSITIONS, "default"),
    note: text,
  })).min(1),
});

export type StoryboardPlan = z.infer<typeof storyboardPlanSchema>;

/**
 * Builds the storyboard from the model's plan. Findings of level "error" mean
 * the plan does not cover the script correctly and must be redone.
 */
export function resolveStoryboardPlan(plan: StoryboardPlan, units: SpeechUnit[]): { storyboard: Storyboard; findings: Finding[] } {
  const findings: Finding[] = [];
  const beats: Beat[] = [];
  let next = 1;
  let lastSection = units[0]?.sectionId ?? "";

  plan.beats.forEach((item, index) => {
    const label = `Beat thứ ${index + 1}`;
    const from = Math.round(item.from);
    const to = Math.round(item.to || item.from);
    const base = { id: "", visual: item.visual, onScreenText: item.onScreenText, transition: item.transition, note: item.note };
    if (from === 0 && to === 0) {
      beats.push({ ...base, sectionId: units[Math.min(next, units.length) - 1]?.sectionId ?? lastSection, speaker: "", text: "" });
      return;
    }
    if (from < 1 || to > units.length || to < from) {
      findings.push({ level: "error", code: "storyboard.range", message: `${label}: from=${from}, to=${to} không hợp lệ. Các đơn vị lời thoại được đánh số 1–${units.length}.` });
      return;
    }
    if (from !== next) {
      findings.push({
        level: "error",
        code: "storyboard.sequence",
        message: from > next
          ? `${label} bắt đầu ở đơn vị ${from} nhưng đơn vị ${next}${from - 1 > next ? `–${from - 1}` : ""} chưa thuộc beat nào. Mỗi đơn vị phải thuộc đúng một beat, theo thứ tự.`
          : `${label} bắt đầu ở đơn vị ${from} nhưng đơn vị này đã thuộc beat trước. Mỗi đơn vị phải thuộc đúng một beat, theo thứ tự.`,
      });
    }
    const covered = units.slice(from - 1, to);
    const first = covered[0]!;
    if (covered.some((unit) => unit.sectionId !== first.sectionId || unit.speaker !== first.speaker)) {
      findings.push({ level: "error", code: "storyboard.span", message: `${label} (đơn vị ${from}–${to}) gộp lời của hai phần hoặc hai người nói khác nhau. Tách thành các beat riêng.` });
    }
    beats.push({ ...base, sectionId: first.sectionId, speaker: first.speaker, text: covered.map((unit) => unit.text).join(" ") });
    lastSection = first.sectionId;
    next = Math.max(next, to + 1);
  });

  if (next <= units.length && !findings.some((finding) => finding.code === "storyboard.range")) {
    findings.push({ level: "error", code: "storyboard.sequence", message: `Đơn vị ${next}–${units.length} chưa thuộc beat nào. Storyboard phải phủ hết lời thoại.` });
  }
  return { storyboard: { beats: numberBeats(beats) }, findings };
}

// ---------- Checks ----------

/** A photographed picture shown for less than this is not taken in. Text cards may be shorter. */
const MIN_PICTURE_SECONDS = 1.2;

/** Screen time for a beat with no speech (title card, pause). */
export const SILENT_BEAT_SECONDS = 2.5;

export function beatSeconds(beat: Beat, wordsPerMinute: number): number {
  const spoken = estimateSpeechSeconds(beat.text, wordsPerMinute);
  return spoken > 0 ? spoken : SILENT_BEAT_SECONDS;
}

export interface StoryboardRules {
  /** Speaking rate of the voice that will read the beats. */
  wordsPerMinute: number;
  /** Longest a single picture should stay on screen, in seconds. */
  maxBeatSeconds: number;
}

export function checkStoryboard(board: Storyboard, script: Script, rules: StoryboardRules): Finding[] {
  const findings: Finding[] = [];

  // Every spoken word of the script must appear, in order, exactly once.
  const expected = normalizeForMatch(scriptSpokenText(script));
  const actual = normalizeForMatch(board.beats.map((beat) => beat.text).join(" "));
  if (expected !== actual) {
    findings.push({ level: "error", code: "storyboard.coverage", message: describeMismatch(expected, actual) });
  }

  const sections = new Set(script.sections.map((section) => section.id));
  const stray = board.beats.find((beat) => !sections.has(beat.sectionId));
  if (stray) {
    findings.push({ level: "error", code: "storyboard.section", message: `Beat ${stray.id} có sectionId "${stray.sectionId}" không tồn tại trong kịch bản.` });
  }

  const long = board.beats.filter((beat) => beatSeconds(beat, rules.wordsPerMinute) > rules.maxBeatSeconds);
  if (long.length) {
    findings.push({
      level: long.length / board.beats.length > 0.25 ? "error" : "warn",
      code: "storyboard.long",
      message: `${long.length} beat dài hơn ${rules.maxBeatSeconds} giây (${long.slice(0, 6).map((b) => b.id).join(", ")}). Tách thành các beat ngắn hơn, mỗi beat một hình.`,
    });
  }

  const flashes = board.beats.filter((beat) => beat.text && beat.visual.kind !== "text" && beatSeconds(beat, rules.wordsPerMinute) < MIN_PICTURE_SECONDS);
  if (flashes.length) {
    findings.push({
      level: "warn",
      code: "storyboard.short",
      message: `${flashes.length} beat ngắn hơn ${MIN_PICTURE_SECONDS} giây (${flashes.slice(0, 6).map((b) => b.id).join(", ")}): hình lướt qua không kịp nhìn. Gộp với beat liền kề hoặc đổi thành thẻ chữ.`,
    });
  }

  for (const beat of board.beats) {
    const { kind, query, description } = beat.visual;
    const needsQuery = kind === "footage" || kind === "image";
    if (needsQuery && !query) {
      findings.push({ level: "error", code: "storyboard.query", message: `Beat ${beat.id} dùng ${kind} nhưng thiếu visual.query (2–5 từ khóa tiếng Anh).` });
    } else if (needsQuery && /[^\x00-\x7F]/.test(query)) {
      findings.push({ level: "error", code: "storyboard.query.lang", message: `Beat ${beat.id}: visual.query "${query}" phải là từ khóa tiếng Anh.` });
    } else if (needsQuery && query.trim().split(/\s+/).length > 6) {
      findings.push({ level: "warn", code: "storyboard.query.long", message: `Beat ${beat.id}: visual.query "${query}" quá dài, kho footage tìm kém với hơn 5 từ.` });
    }
    if ((kind === "title" || kind === "text") && !beat.onScreenText) {
      findings.push({ level: "error", code: "storyboard.text", message: `Beat ${beat.id} dùng ${kind} nhưng thiếu onScreenText.` });
    }
    if (!description) {
      findings.push({ level: "warn", code: "storyboard.description", message: `Beat ${beat.id} thiếu visual.description.` });
    }
  }

  // The same search repeated gives the same clip repeated.
  const queries = new Map<string, string[]>();
  for (const beat of board.beats) {
    const key = beat.visual.query.toLowerCase().trim();
    if (key) queries.set(key, [...(queries.get(key) ?? []), beat.id]);
  }
  const duplicated = [...queries.entries()].filter(([, ids]) => ids.length > 1);
  if (duplicated.length) {
    findings.push({
      level: "warn",
      code: "storyboard.variety",
      message: `Từ khóa lặp lại giữa các beat: ${duplicated.slice(0, 4).map(([q, ids]) => `"${q}" (${ids.join(", ")})`).join("; ")}. Mỗi beat nên có hình riêng.`,
    });
  }

  const total = board.beats.reduce((sum, beat) => sum + beatSeconds(beat, rules.wordsPerMinute), 0);
  findings.push({
    level: "info",
    code: "storyboard.summary",
    message: `${board.beats.length} beat, ước tính ${Math.round(total)} giây, trung bình ${(total / board.beats.length).toFixed(1)} giây mỗi beat.`,
  });
  return findings;
}

/** Explains where the storyboard's spoken text first departs from the script. */
function describeMismatch(expected: string, actual: string): string {
  const a = expected.split(" ");
  const b = actual.split(" ");
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
  const around = (words: string[]) => words.slice(Math.max(0, i - 6), i + 8).join(" ") || "(hết)";
  const kind = i >= b.length ? "Storyboard thiếu lời thoại ở cuối" : i >= a.length ? "Storyboard thừa lời thoại ở cuối" : "Lời thoại trong storyboard khác kịch bản";
  return `${kind}, từ từ thứ ${i + 1}. Kịch bản: "…${around(a)}…". Storyboard: "…${around(b)}…". Trường text của các beat ghép lại phải đúng nguyên văn toàn bộ lời thoại.`;
}
