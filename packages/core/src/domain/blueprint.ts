import { z } from "zod";
import { type Finding, numberOr, requiredText, text, textList } from "./common.ts";
import { countWords, normalizeForMatch } from "../util/text.ts";

/**
 * A blueprint describes how a reference video works, in enough detail to make a
 * new video in the same manner. It is produced by the extract stage and reused
 * by the script and storyboard stages.
 */
export const blueprintSchema = z.object({
  name: requiredText,
  /** Two or three sentences: what this kind of video is and why it holds attention. */
  summary: requiredText,
  audience: z.object({
    who: text,
    need: text,
    /** What the viewer is assumed to know already. */
    level: text,
  }).default({}),
  content: z.object({
    /** The promise made to the viewer at the start. */
    promise: text,
    /** Kind of material: story, explanation, list, case study... */
    type: text,
    /** The parts of the video in order. */
    structure: z.array(z.object({
      name: requiredText,
      /** What this part does for the viewer. */
      job: text,
      /** Share of total running time, 0-100. */
      percent: numberOr(0),
      /** How the part is carried out, concretely. */
      technique: text,
    })).default([]),
    hookPatterns: textList,
    retentionDevices: textList,
    ending: text,
  }).default({}),
  voice: z.object({
    persona: text,
    tone: text,
    /** Forms of address: how the narrator refers to self and to the viewer. */
    address: text,
    sentenceStyle: text,
    vocabulary: text,
    signaturePhrases: textList,
    rhetoricalDevices: textList,
  }).default({}),
  pacing: z.object({
    /** Narration speed as heard, in the reference's own counting unit. */
    wordsPerMinute: numberOr(0),
    /** Typical seconds per beat (one idea with one picture). */
    beatSeconds: numberOr(0),
    rhythm: text,
  }).default({}),
  visuals: z.object({
    /** Overall look. Say "not observable" when only a transcript was given. */
    style: text,
    shotTypes: textList,
    onScreenText: text,
    color: text,
    transitions: text,
    characters: z.array(z.object({ name: text, role: text, look: text })).default([]),
    settings: textList,
  }).default({}),
  audio: z.object({ music: text, soundEffects: text, delivery: text }).default({}),
  /** Step-by-step method to produce a new video of this kind. */
  recipe: textList,
  /** A fill-in outline for new scripts in this style. */
  scriptTemplate: z.array(z.object({
    section: requiredText,
    goal: text,
    percent: numberOr(0),
    instructions: text,
  })).default([]),
  dos: textList,
  donts: textList,
  /** Claims tied to exact quotes from the transcript. */
  evidence: z.array(z.object({ claim: requiredText, quote: text })).default([]),
  /** What could not be determined from the inputs. */
  unknowns: textList,
});

export type Blueprint = z.infer<typeof blueprintSchema>;

/** Facts measured from a transcript by code, given to the model and stored with the blueprint. */
export interface TranscriptMetrics {
  durationSec: number;
  words: number;
  wordsPerMinute: number;
  sentences: number;
  wordsPerSentence: number;
  questionShare: number;
  /** The first ~15 seconds of speech. */
  opening: string;
  /** Seconds between starts of transcript segments, median. */
  medianSegmentSec: number;
}

export function checkBlueprint(blueprint: Blueprint, transcript: string, hasFrames: boolean): Finding[] {
  const findings: Finding[] = [];
  const haystack = normalizeForMatch(transcript);

  if (blueprint.content.structure.length < 3) {
    findings.push({ level: "error", code: "blueprint.structure", message: "content.structure cần ít nhất 3 phần theo thứ tự xuất hiện trong video." });
  } else {
    const total = blueprint.content.structure.reduce((sum, part) => sum + part.percent, 0);
    if (Math.abs(total - 100) > 10) {
      findings.push({ level: "warn", code: "blueprint.structure.percent", message: `Tổng percent của content.structure là ${Math.round(total)}, cần xấp xỉ 100.` });
    }
  }
  if (blueprint.scriptTemplate.length < 3) {
    findings.push({ level: "error", code: "blueprint.template", message: "scriptTemplate cần ít nhất 3 mục để dùng làm dàn ý cho kịch bản mới." });
  } else {
    const total = blueprint.scriptTemplate.reduce((sum, part) => sum + part.percent, 0);
    if (Math.abs(total - 100) > 10) {
      findings.push({ level: "error", code: "blueprint.template.percent", message: `Tổng percent của scriptTemplate là ${Math.round(total)}, phải bằng 100: người viết kịch bản chia thời lượng theo các số này.` });
    }
  }
  // The template is for new topics: it must describe moves, not carry the reference's wording.
  const templateText = normalizeForMatch(blueprint.scriptTemplate.map((part) => `${part.goal} ${part.instructions}`).join(" "));
  const leaked = blueprint.voice.signaturePhrases.filter((phrase) => {
    const key = normalizeForMatch(phrase);
    return key.split(" ").length >= 2 && ` ${templateText} `.includes(` ${key} `);
  });
  if (leaked.length) {
    findings.push({ level: "error", code: "blueprint.template.wording", message: `scriptTemplate chép câu chữ của video gốc: ${leaked.map((p) => `"${p}"`).join(", ")}. Hãy tả thao tác (ví dụ "một câu chuyển ngắn báo hiệu diễn giải lại") thay vì đưa nguyên văn.` });
  }
  if (blueprint.recipe.length < 4) {
    findings.push({ level: "warn", code: "blueprint.recipe", message: "recipe nên có ít nhất 4 bước cụ thể." });
  }

  if (haystack) {
    if (new Set(blueprint.evidence.map((item) => normalizeForMatch(item.quote)).filter(Boolean)).size < 3) {
      findings.push({ level: "error", code: "blueprint.evidence", message: "Cần ít nhất 3 câu trích khác nhau, không để trống, lấy nguyên văn từ transcript." });
    }
    const tooLong = blueprint.evidence.filter((item) => countWords(item.quote) > 20);
    if (tooLong.length) findings.push({ level: "error", code: "blueprint.evidence.length", message: `${tooLong.length} câu trích vượt 20 từ. Chọn đoạn nguyên văn ngắn hơn.` });
    const invented = blueprint.evidence.filter((item) => {
      const quote = normalizeForMatch(item.quote);
      return !quote || !(` ${haystack} `).includes(` ${quote} `);
    });
    for (const item of invented) {
      findings.push({ level: "error", code: "blueprint.evidence.quote", message: `Câu trích không có trong transcript: "${item.quote.slice(0, 120)}". Chỉ trích nguyên văn.` });
    }
    const missingPhrases = blueprint.voice.signaturePhrases.filter((phrase) => !haystack.includes(normalizeForMatch(phrase)));
    if (missingPhrases.length) {
      findings.push({ level: "warn", code: "blueprint.phrases", message: `signaturePhrases không xuất hiện trong transcript: ${missingPhrases.slice(0, 5).map((p) => `"${p}"`).join(", ")}.` });
    }
  }
  if (!hasFrames) {
    const mentionsLimit = blueprint.unknowns.length > 0;
    if (!mentionsLimit) {
      findings.push({ level: "warn", code: "blueprint.unknowns", message: "Không có khung hình tham chiếu nhưng unknowns để trống. Phần hình ảnh cần ghi rõ là suy đoán." });
    }
  }
  return findings;
}
