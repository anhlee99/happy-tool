export type MessagePart = { type: "text"; text: string } | { type: "image"; path: string };

export interface Message {
  role: "system" | "user" | "assistant";
  content: string | MessagePart[];
}

export interface CompletionRequest {
  messages: Message[];
  /** Ask for a JSON object reply, where the provider supports it. */
  json: boolean;
  /** Model override. Empty uses the provider's configured model. */
  model: string;
  /** Short label of what the call is for, shown to a human answering by hand. */
  purpose: string;
  signal?: AbortSignal;
}

export interface Completion {
  text: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

/**
 * A language model backend. Deliberately minimal: messages in, text out. No
 * vendor tool-calling, so any chat endpoint, or a person, can stand in.
 */
export interface LlmProvider {
  readonly id: string;
  complete(request: CompletionRequest): Promise<Completion>;
}

export class LlmError extends Error {
  constructor(message: string, readonly retryable = false) {
    super(message);
  }
}

export function messageText(message: Message): string {
  if (typeof message.content === "string") return message.content;
  return message.content.map((part) => (part.type === "text" ? part.text : `[image: ${part.path}]`)).join("\n");
}
