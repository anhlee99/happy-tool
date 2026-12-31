import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { processIsAlive } from "../util/process.ts";
import { type Completion, type CompletionRequest, LlmError, type LlmProvider, type Message, messageText } from "./types.ts";

/**
 * The "manual" provider: no API. Each request is written to an inbox folder and
 * the call waits until someone writes the answer file. That someone can be the
 * user pasting a reply from any chat app, or another agent acting as the model.
 *
 *   <inbox>/<id>.request.md    the prompt, readable as is
 *   <inbox>/<id>.response.md   write this file to answer
 *   <inbox>/done/              both files are moved here afterwards
 *
 * The folder is the only state, so answers can come from the web page, the CLI
 * or a plain file copy.
 */
export interface PendingRequest {
  id: string;
  purpose: string;
  output: "text" | "image";
  createdAt: string;
  /** The full prompt as markdown. */
  prompt: string;
  images: string[];
  requestFile: string;
  responseFile: string;
}

const POLL_MS = 400;

function renderRequest(id: string, request: CompletionRequest): string {
  const lines = [`<!-- id: ${id} | purpose: ${request.purpose} | json: ${request.json} -->`];
  for (const message of request.messages) {
    lines.push(`\n<!-- ===== ${message.role.toUpperCase()} ===== -->\n`, messageText(message));
  }
  return `${lines.join("\n")}\n`;
}

function imagesOf(messages: Message[]): string[] {
  return messages.flatMap((message) => (typeof message.content === "string" ? [] : message.content.flatMap((part) => (part.type === "image" ? [part.path] : []))));
}

export class ManualInbox {
  constructor(readonly dir: string) {}

  private ensure(): void {
    fs.mkdirSync(path.join(this.dir, "done"), { recursive: true });
  }

  responseFile(id: string, image = false): string {
    return path.join(this.dir, `${id}.response.${image ? "image" : "md"}`);
  }

  create(request: CompletionRequest, output: "text" | "image" = "text"): string {
    this.ensure();
    const id = `${new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14)}-${request.purpose.replace(/[^a-z0-9]+/gi, "-")}-${randomBytes(2).toString("hex")}`;
    fs.writeFileSync(path.join(this.dir, `${id}.request.md`), renderRequest(id, request), "utf8");
    fs.writeFileSync(path.join(this.dir, `${id}.request.json`), JSON.stringify({ id, output, purpose: request.purpose, createdAt: new Date().toISOString(), images: imagesOf(request.messages), pid: process.pid }), "utf8");
    return id;
  }

  pending(): PendingRequest[] {
    if (!fs.existsSync(this.dir)) return [];
    const out: PendingRequest[] = [];
    for (const name of fs.readdirSync(this.dir).sort()) {
      if (!name.endsWith(".request.json")) continue;
      const id = name.slice(0, -".request.json".length);
      try {
        const meta = JSON.parse(fs.readFileSync(path.join(this.dir, name), "utf8")) as { output?: "text" | "image"; purpose: string; createdAt: string; images: string[]; pid?: number };
        // The process that asked is gone, so nobody would read the answer.
        if (meta.pid && !processIsAlive(meta.pid)) {
          this.discard(id);
          continue;
        }
        const requestFile = path.join(this.dir, `${id}.request.md`);
        const responseFile = this.responseFile(id, meta.output === "image");
        if (fs.existsSync(responseFile)) continue;
        out.push({ id, output: meta.output ?? "text", purpose: meta.purpose, createdAt: meta.createdAt, images: meta.images, prompt: fs.readFileSync(requestFile, "utf8"), requestFile, responseFile });
      } catch {
        // A half-written file: it will be complete on the next listing.
      }
    }
    return out;
  }

  /** Answers a pending request. Returns false if the request does not exist. */
  answerImage(id: string, bytes: Uint8Array): boolean {
    const item = this.pending().find((entry) => entry.id === id && entry.output === "image");
    if (!item) return false;
    const temp = item.responseFile + ".tmp";
    fs.writeFileSync(temp, bytes, { flag: "wx" });
    fs.renameSync(temp, item.responseFile);
    return true;
  }

  answer(id: string, text: string): boolean {
    if (!text.trim() || !this.pending().some((entry) => entry.id === id && entry.output === "text")) return false;
    // Write then rename, so the waiting call never reads a partial file.
    const temp = `${this.responseFile(id)}.tmp`;
    fs.writeFileSync(temp, text, "utf8");
    fs.renameSync(temp, this.responseFile(id));
    return true;
  }

  /** Removes a request that nobody is waiting for any more. */
  discard(id: string): void {
    for (const suffix of [".request.md", ".request.json", ".response.md", ".response.image"]) {
      fs.rmSync(path.join(this.dir, `${id}${suffix}`), { force: true });
    }
  }

  archive(id: string): void {
    this.ensure();
    for (const suffix of [".request.md", ".response.md"]) {
      const from = path.join(this.dir, `${id}${suffix}`);
      if (fs.existsSync(from)) fs.renameSync(from, path.join(this.dir, "done", `${id}${suffix}`));
    }
    fs.rmSync(path.join(this.dir, `${id}.request.json`), { force: true });
  }
}

export class ManualProvider implements LlmProvider {
  readonly id = "manual";

  constructor(private readonly inbox: ManualInbox) {}

  async complete(request: CompletionRequest): Promise<Completion> {
    request.signal?.throwIfAborted();
    const id = this.inbox.create(request);
    const file = this.inbox.responseFile(id);
    try {
      // Accept the answer once the file has stopped changing: an editor or a
      // copy may still be writing it when it first appears.
      let lastSize = -1;
      for (;;) {
        if (request.signal?.aborted) throw request.signal.reason ?? new Error("aborted");
        const size = fs.existsSync(file) ? fs.statSync(file).size : -1;
        if (size >= 0 && size === lastSize) break;
        lastSize = size;
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      }
    } catch (error) {
      this.inbox.discard(id);
      throw error;
    }
    const text = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
    this.inbox.archive(id);
    if (!text.trim()) throw new LlmError("Câu trả lời thủ công bị để trống.");
    return { text, model: "manual", inputTokens: 0, outputTokens: 0 };
  }
}
