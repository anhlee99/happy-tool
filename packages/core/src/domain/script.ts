import { z } from "zod";
import { type Finding, requiredText, text, textList } from "./common.ts";
import { BREATH_OVERHEAD, estimateSpeechSeconds, wordBudget } from "./timing.ts";
import { countWords, normalizeForMatch } from "../util/text.ts";

export const lineSchema = z.object({
  /** Who speaks. Empty means the narrator. */
  speaker: text,
  /** Exactly what is said aloud. No stage directions. */
  text: requiredText,
});

export const scriptSchema = z.object({
  title: requiredText,
  /** Alternative titles for the upload. */
  titleOptions: textList,
  /** One sentence: what the viewer gets. */
  logline: text,
  sections: z.array(z.object({
    id: text,
    name: requiredText,
    /** What this section must achieve for the viewer. */
    purpose: text,
    lines: z.array(lineSchema).min(1),
    /** What is on screen during this section, in general terms. */
    visualIdea: text,
  })).min(1),
  /** Facts in the script that the user should verify before publishing. */
  factsToVerify: textList,
  notes: text,
}).transform((script) => ({
  ...script,
  sections: script.sections.map((section, index) => ({ ...section, id: `s${String(index + 1).padStart(2, "0")}` })),
}));

export type Script = z.infer<typeof scriptSchema>;
export type ScriptLine = z.infer<typeof lineSchema>;

export interface ScriptBrief {
  targetSeconds: number;
  /** Speaking rate of the voice that will read the script. */
  wordsPerMinute: number;
  /** Names the script may use as speakers. Empty means only the narrator. */
  speakers: string[];
  /** Catchphrases of the reference video, which a new script should not copy. */
  referencePhrases: string[];
}

/** Accepted spread around the word target, as told to the writer. */
export const WORD_TOLERANCE = 0.08;
/** Spread the check accepts. Wider than what the writer is told, so a compliant script always passes. */
const CHECK_TOLERANCE = 0.12;

export function scriptLines(script: Script): ScriptLine[] {
  return script.sections.flatMap((section) => section.lines);
}

export function scriptSpokenText(script: Script): string {
  return scriptLines(script).map((line) => line.text).join(" ");
}

/** Estimated running time of the finished video for this script. */
export function estimateScriptSeconds(script: Script, wordsPerMinute: number): number {
  return estimateSpeechSeconds(scriptSpokenText(script), wordsPerMinute) * BREATH_OVERHEAD;
}

const STAGE_DIRECTION = /\[[^\]]{2,}\]|\((?:nhạc|cười|ngừng|cảnh|music|pause|sfx|beat)[^)]*\)/i;

export function checkScript(script: Script, brief: ScriptBrief): Finding[] {
  const findings: Finding[] = [];
  const words = countWords(scriptSpokenText(script));
  const seconds = estimateScriptSeconds(script, brief.wordsPerMinute);
  const target = wordBudget(brief.targetSeconds, brief.wordsPerMinute);
  const summary = `Lời thoại có ${words} từ, ước tính ${Math.round(seconds)} giây, mục tiêu ${brief.targetSeconds} giây`;
  if (Math.abs(words - target) > target * CHECK_TOLERANCE) {
    findings.push({
      level: "error",
      code: "script.duration",
      message: `${summary}. Hãy ${words < target ? `viết thêm khoảng ${target - words} từ` : `cắt bớt khoảng ${words - target} từ`} để tổng lời thoại nằm trong ${Math.round(target * (1 - WORD_TOLERANCE))}–${Math.round(target * (1 + WORD_TOLERANCE))} từ.`,
    });
  } else {
    findings.push({ level: "info", code: "script.duration", message: `${summary}.` });
  }

  const directions = scriptLines(script).filter((line) => STAGE_DIRECTION.test(line.text));
  if (directions.length) {
    findings.push({
      level: "error",
      code: "script.directions",
      message: `Có ${directions.length} câu thoại chứa chỉ dẫn trong ngoặc, ví dụ "${directions[0]!.text.slice(0, 80)}". lines[].text chỉ chứa lời được đọc lên, chỉ dẫn hình ảnh đặt ở visualIdea.`,
    });
  }

  const first = script.sections[0]!;
  const hookSeconds = estimateSpeechSeconds(first.lines.map((line) => line.text).join(" "), brief.wordsPerMinute);
  const hookLimit = Math.max(12, brief.targetSeconds * 0.2);
  if (script.sections.length > 1 && hookSeconds > hookLimit) {
    findings.push({ level: "warn", code: "script.hook", message: `Phần mở đầu dài khoảng ${Math.round(hookSeconds)} giây. Nên dưới ${Math.round(hookLimit)} giây để vào chuyện nhanh.` });
  }

  const known = new Set(brief.speakers.map(normalizeForMatch));
  const unknown = [...new Set(scriptLines(script).map((line) => line.speaker).filter((speaker) => speaker && !known.has(normalizeForMatch(speaker))))];
  if (unknown.length) {
    findings.push({ level: "warn", code: "script.speakers", message: `Người nói không có trong danh sách nhân vật của kênh: ${unknown.join(", ")}.` });
  }

  const spoken = ` ${normalizeForMatch(scriptSpokenText(script))} `;
  const borrowed = brief.referencePhrases.filter((phrase) => {
    const key = normalizeForMatch(phrase);
    return key.split(" ").length >= 2 && spoken.includes(` ${key} `);
  });
  if (borrowed.length) {
    findings.push({ level: "warn", code: "script.borrowed", message: `Kịch bản dùng lại câu cửa miệng của video tham chiếu: ${borrowed.map((phrase) => `"${phrase}"`).join(", ")}. Nên thay bằng cách nói riêng của kênh.` });
  }

  const seen = new Map<string, number>();
  for (const line of scriptLines(script)) {
    const key = normalizeForMatch(line.text);
    if (key.split(" ").length >= 6) seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  const repeated = [...seen.values()].filter((count) => count > 1).length;
  if (repeated) findings.push({ level: "warn", code: "script.repeat", message: `Có ${repeated} câu thoại bị lặp nguyên văn.` });

  return findings;
}
