import { setTimeout as delay } from "node:timers/promises";
import type { Store, Run } from "../db/store.ts";
import { type Finding, hasErrors } from "../domain/common.ts";
import { extractJsonObject, JsonExtractError, stripNulls } from "../util/json.ts";
import { renderSkill, type Skills } from "../skills/skills.ts";
import type { LlmRegistry } from "./registry.ts";
import { LlmError, type Message, type MessagePart } from "./types.ts";
import { ZodError, type ZodType, type ZodTypeDef } from "zod";

export interface SkillRunInput<T> {
  snapshot?: import("../pipeline/stages/replay.ts").Snapshot;
  skillId: string;
  variables: Record<string, string>;
  /** Image files attached to the user message. */
  images?: string[];
  /** Shape of the JSON reply. */
  schema: ZodType<T, ZodTypeDef, unknown>;
  /** Domain checks on the parsed value. "error" findings trigger a repair attempt. */
  check?: (value: T) => Finding[];
  projectId?: string | null;
  /** Provider override. Empty uses the configured default. */
  provider?: string;
  model?: string;
  /** How many times the model may be asked to fix its answer. */
  maxRepairs?: number;
  signal?: AbortSignal;
  onAttempt?: (attempt: number) => void;
}

export interface SkillRunResult<T> {
  value: T;
  findings: Finding[];
  run: Run;
}

export class SkillRunError extends Error {
  constructor(message: string, readonly runId: string) {
    super(message);
  }
}

export interface SkillRunnerDeps {
  store: Store;
  skills: Skills;
  llm: LlmRegistry;
  /** Wait between provider retries, in ms per attempt number. Replaced in tests. */
  backoffMs?: (attempt: number) => number;
}

function describeZodError(error: ZodError): string {
  return error.issues.slice(0, 8).map((issue) => `- ${issue.path.join(".") || "(gốc)"}: ${issue.message}`).join("\n");
}

function repairMessage(problems: string): string {
  return `Câu trả lời trên chưa dùng được vì các lỗi sau:\n${problems}\n\nHãy sửa đúng các lỗi này, giữ nguyên những phần đã đạt, và trả lại TOÀN BỘ JSON object hoàn chỉnh. Không giải thích thêm.`;
}

/**
 * Runs one skill: renders the prompt, calls the model, parses and checks the
 * reply, and asks the model to repair it when checks fail. Everything is
 * recorded as a run, tied to the exact prompt text by hash.
 *
 * Outcome policy:
 * - No parseable, schema-valid reply after all attempts: throws SkillRunError.
 * - A valid reply that still has "error" findings: returned with the findings,
 *   so the user can see and fix it instead of losing the work.
 */
export async function runSkill<T>(deps: SkillRunnerDeps, input: SkillRunInput<T>): Promise<SkillRunResult<T>> {
  const { store, skills, llm } = deps;
  const skill = skills.get(input.skillId);
  const rendered = renderSkill(skill, input.variables);
  const promptHash = store.savePromptVersion(skill.id, skill.body);
  const provider = llm.get(input.provider);
  const model = input.model || llm.modelFor(skill.stage);
  const run = store.createRun({ snapshot: input.snapshot, skillId: skill.id, promptHash, projectId: input.projectId ?? null, provider: provider.id, variables: input.variables });

  const userContent: string | MessagePart[] = input.images?.length
    ? [{ type: "text", text: rendered.user }, ...input.images.map((file): MessagePart => ({ type: "image", path: file }))]
    : rendered.user;
  const messages: Message[] = [{ role: "system", content: rendered.system }, { role: "user", content: userContent }];

  const maxAttempts = 1 + (input.maxRepairs ?? 2);
  const totals = { inputTokens: 0, outputTokens: 0, latencyMs: 0, model: model || "" };
  let best: { value: T; findings: Finding[]; text: string } | null = null;
  let lastProblem = "";
  let attempts = 0;

  const finish = (status: "ok" | "failed", error: string | null) =>
    store.finishRun(run.id, { status, output: best?.text ?? null, error, findings: best?.findings ?? [], attempts, ...totals });

  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      attempts = attempt;
      input.onAttempt?.(attempt);
      const text = await callWithRetry(deps, run.id, attempt, messages, () =>
        provider.complete({ messages, json: true, model, purpose: skill.id, signal: input.signal }), totals, input.signal);

      let problems: string;
      try {
        const value = input.schema.parse(stripNulls(extractJsonObject(text)));
        const findings = input.check ? input.check(value) : [];
        const errorCount = (list: Finding[]) => list.filter((finding) => finding.level === "error").length;
        if (!best || errorCount(findings) <= errorCount(best.findings)) best = { value, findings, text };
        if (!hasErrors(findings)) break;
        problems = findings.filter((finding) => finding.level === "error").map((finding) => `- ${finding.message}`).join("\n");
      } catch (error) {
        if (error instanceof JsonExtractError) problems = "- Câu trả lời không chứa JSON object hợp lệ.";
        else if (error instanceof ZodError) problems = `JSON sai cấu trúc:\n${describeZodError(error)}`;
        else throw error;
      }
      lastProblem = problems;
      messages.push({ role: "assistant", content: text }, { role: "user", content: repairMessage(problems) });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (best && error instanceof LlmError && !input.signal?.aborted) {
      best.findings.push({ level: "warn", code: "llm.repair", message: `Đã giữ bản tốt nhất vì lượt sửa gặp lỗi: ${message}` });
      return { value: best.value, findings: best.findings, run: finish("ok", null) };
    }
    finish("failed", input.signal?.aborted ? "Đã dừng." : message);
    throw error;
  }

  if (!best) {
    finish("failed", lastProblem);
    throw new SkillRunError(`Model không trả về kết quả dùng được sau ${attempts} lần thử.\n${lastProblem}`, run.id);
  }
  return { value: best.value, findings: best.findings, run: finish("ok", null) };
}

async function callWithRetry(
  deps: SkillRunnerDeps,
  runId: string,
  attempt: number,
  messages: Message[],
  call: () => Promise<{ text: string; model: string; inputTokens: number; outputTokens: number }>,
  totals: { inputTokens: number; outputTokens: number; latencyMs: number; model: string },
  signal?: AbortSignal,
): Promise<string> {
  const backoff = deps.backoffMs ?? ((n: number) => Math.min(2 ** n, 8) * 1000);
  for (let retry = 0; ; retry += 1) {
    signal?.throwIfAborted();
    const started = Date.now();
    try {
      const completion = await call();
      const latencyMs = Date.now() - started;
      totals.inputTokens += completion.inputTokens;
      totals.outputTokens += completion.outputTokens;
      totals.latencyMs += latencyMs;
      totals.model = completion.model;
      deps.store.addLlmCall({ runId, attempt, messages, response: completion.text, error: null, latencyMs });
      return completion.text;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const latencyMs = Date.now() - started;
      totals.latencyMs += latencyMs;
      deps.store.addLlmCall({ runId, attempt, messages, response: null, error: message, latencyMs });
      if (!(error instanceof LlmError) || !error.retryable || retry >= deps.llm.retries) throw error;
      await delay(backoff(retry), undefined, { signal });
    }
  }
}
