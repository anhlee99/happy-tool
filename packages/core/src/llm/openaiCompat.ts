import fs from "node:fs";
import path from "node:path";
import type { LlmConfig } from "../config.ts";
import { type Completion, type CompletionRequest, LlmError, type LlmProvider, type Message } from "./types.ts";

const RETRYABLE_STATUS = new Set([408, 409, 429]);
const MIME: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif" };

interface Preset {
  baseUrl: string;
  needsKey: boolean;
  headers?: Record<string, string>;
}

/** Known hosts that speak the OpenAI chat-completions protocol. */
export const PRESETS: Record<string, Preset> = {
  openai: { baseUrl: "", needsKey: false },
  openrouter: { baseUrl: "https://openrouter.ai/api/v1", needsKey: true, headers: { "X-Title": "Happy Studio" } },
};

function toWire(message: Message): unknown {
  if (typeof message.content === "string") return message;
  return {
    role: message.role,
    content: message.content.map((part) => {
      if (part.type === "text") return part;
      const mime = MIME[path.extname(part.path).toLowerCase()] ?? "image/png";
      return { type: "image_url", image_url: { url: `data:${mime};base64,${fs.readFileSync(part.path).toString("base64")}` } };
    }),
  };
}

export class OpenAiCompatProvider implements LlmProvider {
  private readonly baseUrl: string;
  private readonly headers: Record<string, string>;

  constructor(readonly id: string, private readonly config: LlmConfig, private readonly fetchFn: typeof fetch = fetch) {
    const preset = PRESETS[id] ?? PRESETS.openai!;
    this.baseUrl = (config.baseUrl || preset.baseUrl).replace(/\/+$/, "");
    if (!this.baseUrl) throw new LlmError(`LLM_PROVIDER=${id} cần LLM_BASE_URL.`);
    if (!config.model) throw new LlmError(`LLM_PROVIDER=${id} cần LLM_MODEL.`);
    if (preset.needsKey && !config.apiKey) throw new LlmError(`LLM_PROVIDER=${id} cần LLM_API_KEY.`);
    this.headers = { "Content-Type": "application/json", ...preset.headers };
    if (config.apiKey) this.headers.Authorization = `Bearer ${config.apiKey}`;
  }

  async complete(request: CompletionRequest): Promise<Completion> {
    const model = request.model || this.config.model;
    const body: Record<string, unknown> = { model, messages: request.messages.map(toWire) };
    if (request.json && this.config.jsonMode) body.response_format = { type: "json_object" };
    if (this.config.temperature !== null) body.temperature = this.config.temperature;

    const timeout = AbortSignal.timeout(this.config.timeoutSec * 1000);
    const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;
    let response: Response;
    let raw: string;
    try {
      response = await this.fetchFn(`${this.baseUrl}/chat/completions`, { method: "POST", headers: this.headers, body: JSON.stringify(body), signal });
      raw = await response.text();
    } catch (error) {
      if (request.signal?.aborted) throw error;
      const cause = error instanceof Error ? ((error.cause as { code?: string } | undefined)?.code ?? error.message) : String(error);
      throw new LlmError(`Không gọi được ${this.baseUrl}: ${cause}`, true);
    }

    let data: any = null;
    try {
      data = JSON.parse(raw);
    } catch {
      // handled below
    }
    if (!response.ok) {
      const detail = data?.error?.message ?? raw.slice(0, 300);
      throw new LlmError(`Model trả về HTTP ${response.status}: ${detail}`, RETRYABLE_STATUS.has(response.status) || response.status >= 500);
    }
    // Some gateways report failures inside a 200 response.
    if (data?.error) {
      const code = Number(data.error.code);
      throw new LlmError(`Model báo lỗi: ${data.error.message ?? JSON.stringify(data.error)}`, RETRYABLE_STATUS.has(code) || code >= 500);
    }
    const content = data?.choices?.[0]?.message?.content;
    const text = Array.isArray(content) ? content.map((part: any) => part?.text ?? "").join("") : content;
    if (typeof text !== "string" || !text.trim()) throw new LlmError("Model trả về nội dung rỗng.", true);
    return {
      text,
      model: typeof data.model === "string" ? data.model : model,
      inputTokens: Number(data.usage?.prompt_tokens ?? 0),
      outputTokens: Number(data.usage?.completion_tokens ?? 0),
    };
  }
}
