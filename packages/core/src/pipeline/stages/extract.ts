import { z } from "zod";
import { newId } from "../../db/store.ts";
import { blueprintSchema, checkBlueprint, measureTranscript, parseTranscript, type Segment, transcriptForPrompt, transcriptText } from "../../domain/index.ts";
import { runSkill } from "../../llm/runSkill.ts";
import { clip } from "../../util/text.ts";
import { languageName } from "../context.ts";
import { type Stage, StageError } from "../types.ts";

const params = z.object({
  /** Link to the reference video. Optional when a transcript is pasted. */
  url: z.string().trim().default(""),
  /** Pasted transcript: SRT, VTT, YouTube copy format, or plain text. */
  transcript: z.string().default(""),
  title: z.string().trim().default(""),
  /** What the user noticed about the video: visuals, music, anything not in the words. */
  notes: z.string().trim().default(""),
  /** Language the blueprint is written in. */
  language: z.string().trim().default("vi"),
  provider: z.string().default(""),
}).refine((value) => value.url || value.transcript.trim(), { message: "Cần url hoặc transcript." });

const TRANSCRIPT_LIMIT = 60_000;
const MAX_FRAMES = 12;

/** Keeps the start and end of a very long transcript, where structure shows most. */
function fitTranscript(text: string): string {
  if (text.length <= TRANSCRIPT_LIMIT) return text;
  const head = text.slice(0, TRANSCRIPT_LIMIT * 0.6);
  const tail = text.slice(-TRANSCRIPT_LIMIT * 0.4);
  return `${head}\n\n[… đã lược ${text.length - TRANSCRIPT_LIMIT} ký tự ở giữa …]\n\n${tail}`;
}

/**
 * Extract: reference video -> blueprint. Code fetches and measures; the model
 * interprets. Every claim the model makes about the words must be backed by an
 * exact quote, which checkBlueprint verifies against the transcript.
 */
export const extractStage: Stage<z.infer<typeof params>, { blueprintId: string }> = {
  id: "extract",
  title: "Trích xuất cấu trúc",
  params,
  async run(studio, input, job) {
    let segments: Segment[] = parseTranscript(input.transcript);
    let title = input.title;
    let author = "";
    let description = "";
    let durationSec = 0;
    let frames: string[] = [];

    if (input.url) {
      const source = studio.tools.references.all().find((item) => item.canHandle(input.url));
      if (!source && !segments.length) {
        throw new StageError("Chưa có công cụ đọc được link này. Hãy dán transcript của video vào ô Transcript.");
      }
      if (source) {
        job.progress(0.05, "Đang lấy thông tin video");
        try {
          const reference = await source.fetch(input.url, { workDir: studio.storage.referenceDir(newId("ref")), language: input.language, signal: job.signal });
          title ||= reference.title;
          author = reference.author;
          description = reference.description;
          durationSec = reference.durationSec;
          frames = reference.frames.slice(0, MAX_FRAMES);
          if (!segments.length) segments = reference.segments;
        } catch (error) {
          if (job.signal.aborted) throw error;
          const reason = error instanceof Error ? error.message : String(error);
          if (!segments.length) {
            throw new StageError(`Không lấy được video (${reason}). Hãy mở video, chép transcript và dán vào ô Transcript rồi chạy lại.`);
          }
          // A pasted transcript is enough to continue without the fetch.
        }
      }
    }
    if (!segments.length) throw new StageError("Không lấy được phụ đề để phân tích. Hãy dán transcript vào ô Transcript.");

    const transcript = transcriptText(segments);
    const metrics = measureTranscript(segments, durationSec);
    const metricLines = [
      metrics.durationSec ? `- Thời lượng: ${metrics.durationSec} giây` : "- Thời lượng: không rõ",
      `- Số từ: ${metrics.words}`,
      metrics.wordsPerMinute ? `- Tốc độ nói: ${metrics.wordsPerMinute} từ/phút` : "- Tốc độ nói: không đo được (transcript không có mốc thời gian)",
      `- Số câu: ${metrics.sentences}, trung bình ${metrics.wordsPerSentence} từ mỗi câu`,
      `- Tỉ lệ câu hỏi: ${Math.round(metrics.questionShare * 100)}%`,
      metrics.medianSegmentSec ? `- Độ dài trung vị một đoạn phụ đề: ${metrics.medianSegmentSec} giây` : "",
      `- 15 giây đầu: "${metrics.opening}"`,
    ].filter(Boolean).join("\n");

    job.progress(0.2, "Đang phân tích");
    const result = await runSkill(studio, {
      snapshot: { kind: "extract", transcript, frames: frames.map((file) => studio.storage.relative(file)) },
      skillId: "extract.blueprint",
      provider: input.provider,
      signal: job.signal,
      images: frames,
      schema: blueprintSchema,
      check: (value) => checkBlueprint(value, transcript, frames.length > 0),
      onAttempt: (attempt) => job.progress(0.2 + attempt * 0.2, attempt > 1 ? `Đang sửa lỗi (lần ${attempt})` : "Đang phân tích"),
      variables: {
        language: languageName(input.language),
        title,
        author,
        url: input.url,
        description: clip(description, 1500),
        metrics: metricLines,
        transcript: fitTranscript(transcriptForPrompt(segments)),
        notes: input.notes,
        frames: frames.length ? `${frames.length} khung hình đính kèm, theo thứ tự thời gian.` : "",
      },
    });

    const record = studio.store.saveBlueprint({
      hasFrames: frames.length > 0,
      sourceUrl: input.url,
      sourceTitle: title,
      transcript,
      metrics,
      data: result.value,
      findings: result.findings,
      author: "stage",
      runId: result.run.id,
    });
    return { blueprintId: record.id };
  },
};
