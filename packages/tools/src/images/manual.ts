import fs from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import type { ImageGenerator, ImageRequest, ManualInbox } from "@studio/core";

export class ManualImages implements ImageGenerator {
  readonly id = "manual";
  constructor(private readonly inbox: ManualInbox) {}

  async generate({ prompt, references, signal }: ImageRequest): Promise<File> {
    signal.throwIfAborted();
    const id = this.inbox.create({
      purpose: "assets.illustrate", model: "manual", json: false, signal,
      messages: [{ role: "user", content: [
        { type: "text", text: prompt },
        ...references.map((path) => ({ type: "image" as const, path })),
      ] }],
    }, "image");
    const response = this.inbox.responseFile(id, true);
    try {
      while (!fs.existsSync(response)) await delay(300, undefined, { signal });
      signal.throwIfAborted();
      const bytes = await fs.promises.readFile(response);
      return new File([bytes], bytes[0] === 255 ? "illustration.jpg" : "illustration.png");
    } finally {
      this.inbox.discard(id);
    }
  }
}
