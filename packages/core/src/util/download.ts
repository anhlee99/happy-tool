import fs from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";

export const USER_AGENT = "HappyStudio/2.0 (local video production tool)";

/**
 * Streams a URL to a file. Writes to a temporary name and renames on success,
 * so a file that exists is always complete. Refuses responses over `maxBytes`.
 */
export async function downloadFile(url: string, file: string, options: { maxBytes?: number; signal?: AbortSignal; headers?: Record<string, string> } = {}): Promise<number> {
  const maxBytes = options.maxBytes ?? 150 * 1024 * 1024;
  const response = await fetch(url, { signal: options.signal, headers: { "User-Agent": USER_AGENT, ...options.headers }, redirect: "follow" });
  if (!response.ok || !response.body) throw new Error(`Tải ${url} thất bại: HTTP ${response.status}`);
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > maxBytes) throw new Error(`File quá lớn (${Math.round(declared / 1e6)} MB): ${url}`);

  const temp = `${file}.part`;
  let received = 0;
  const source = Readable.fromWeb(response.body as unknown as WebReadableStream<Uint8Array>);
  source.on("data", (chunk: Buffer) => {
    received += chunk.length;
    if (received > maxBytes) source.destroy(new Error(`File quá lớn (hơn ${Math.round(maxBytes / 1e6)} MB): ${url}`));
  });
  try {
    await pipeline(source, fs.createWriteStream(temp));
    fs.renameSync(temp, file);
  } catch (error) {
    fs.rmSync(temp, { force: true });
    throw error;
  }
  return received;
}

/** Runs `worker` over `items` with at most `limit` running at once, keeping result order. */
export async function mapLimit<T, R>(items: T[], limit: number, worker: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await worker(items[index]!, index);
    }
  });
  await Promise.all(lanes);
  return results;
}
