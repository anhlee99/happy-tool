import { setTimeout as delay } from "node:timers/promises";
import path from "node:path";
import { USER_AGENT } from "@studio/core";

const sleep = (ms: number, signal?: AbortSignal) => delay(ms, undefined, { signal });

/**
 * Spaces out calls to one API: at most one at a time, at least `intervalMs`
 * apart. Free APIs answer bursts with "429 Too Many Requests".
 */
export class Throttle {
  private tail: Promise<unknown> = Promise.resolve();

  constructor(private readonly intervalMs: number) {}

  run<T>(task: () => Promise<T>): Promise<T> {
    const result = this.tail.then(task);
    this.tail = result.catch(() => undefined).then(() => sleep(this.intervalMs));
    return result;
  }
}

const MAX_TRIES = 3;

/**
 * GET a JSON API. Waits and retries when the server says it is busy. Errors
 * carry the status and the start of the body, which is where APIs explain themselves.
 */
export async function getJson<T>(url: string, options: { headers?: Record<string, string>; signal?: AbortSignal } = {}): Promise<T> {
  let response: Response;
  let body: string;
  for (let attempt = 1; ; attempt += 1) {
    const timeout = AbortSignal.timeout(30_000);
    response = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json", ...options.headers },
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
    });
    body = await response.text();
    if (response.status !== 429 || attempt >= MAX_TRIES) break;
    const retryAfter = Number(response.headers.get("retry-after"));
    await sleep(Math.min(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : attempt * 2000, 10_000), options.signal);
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${body.replace(/\s+/g, " ").slice(0, 160)}`);
  try {
    return JSON.parse(body) as T;
  } catch {
    throw new Error(`Phản hồi không phải JSON: ${body.replace(/\s+/g, " ").slice(0, 160)}`);
  }
}

const KNOWN = new Set([".mp4", ".webm", ".mov", ".jpg", ".jpeg", ".png", ".webp", ".gif"]);

/** File extension of a URL's path, or `fallback` when it is missing or unusual. */
export function extensionOf(url: string, fallback: string): string {
  try {
    const ext = path.extname(new URL(url).pathname).toLowerCase();
    return KNOWN.has(ext) ? ext : fallback;
  } catch {
    return fallback;
  }
}

export function stripHtml(html: string): string {
  return html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, " ").trim();
}
