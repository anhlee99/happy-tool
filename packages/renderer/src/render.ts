import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { RenderRequest, VideoRenderer } from "@studio/core";

const SOURCE_DIR = path.dirname(fileURLToPath(import.meta.url));
const ENTRY = path.join(SOURCE_DIR, "composition", "index.tsx");

const MIME: Record<string, string> = {
  ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".m4a": "audio/mp4",
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif",
};

export function contentType(file: string): string {
  return MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream";
}

/** Parses a single-range `Range` header. Returns null when absent or unsatisfiable. */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? "");
  if (!match || (!match[1] && !match[2])) return null;
  let start: number;
  let end: number;
  if (!match[1]) {
    start = Math.max(0, size - Number(match[2]));
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  }
  return start <= end && start < size ? { start, end } : null;
}

/** Serves files under `root` on a random local port, for the headless browser to load media from. */
async function serveMedia(root: string): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    let file: string;
    try {
      file = path.resolve(root, decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname).replace(/^\/+/, ""));
    } catch {
      res.writeHead(400).end();
      return;
    }
    const rel = path.relative(root, file);
    if (rel.startsWith("..") || path.isAbsolute(rel) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404).end();
      return;
    }
    const size = fs.statSync(file).size;
    const headers: Record<string, string | number> = { "Content-Type": contentType(file), "Accept-Ranges": "bytes", "Access-Control-Allow-Origin": "*" };
    const range = parseRange(req.headers.range, size);
    if (range) {
      res.writeHead(206, { ...headers, "Content-Range": `bytes ${range.start}-${range.end}/${size}`, "Content-Length": range.end - range.start + 1 });
      fs.createReadStream(file, range).pipe(res);
    } else {
      res.writeHead(200, { ...headers, "Content-Length": size });
      fs.createReadStream(file).pipe(res);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    }),
  };
}

/** Fingerprint of the composition's source, to know when the cached bundle is stale. */
function sourceFingerprint(dir: string): string {
  const hash = createHash("sha256");
  const walk = (folder: string) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) walk(full);
      else hash.update(entry.name).update(String(fs.statSync(full).mtimeMs)).update(String(fs.statSync(full).size));
    }
  };
  walk(dir);
  return hash.digest("hex").slice(0, 16);
}

const BROWSERS: Record<string, string[]> = {
  win32: [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  ],
  darwin: ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"],
  linux: ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge"],
};

export interface BrowserChoice {
  executable: string;
  /**
   * "headless-shell" is Chrome's stripped rendering binary: measured about 2.5x
   * faster than a desktop Chrome for this job. "chrome-for-testing" is how
   * Remotion drives a full desktop browser.
   */
  mode: "headless-shell" | "chrome-for-testing";
}

const isHeadlessShell = (file: string) => /headless[-_]shell/i.test(path.basename(file));

/** Looks for a headless shell under `dir`, where `npm run setup:browser` puts it. */
function findHeadlessShell(dir: string, depth = 4): string | null {
  if (depth < 0 || !fs.existsSync(dir)) return null;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isFile() && isHeadlessShell(full) && ["", ".exe"].includes(path.extname(entry.name))) return full;
    if (entry.isDirectory()) {
      const found = findHeadlessShell(full, depth - 1);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Chooses the browser to render with: the configured one, else a headless shell
 * in `browsersDir`, else an installed Chrome or Edge. Null means none was
 * found and Remotion should download its own.
 */
export function findBrowser(configured: string, browsersDir = ""): BrowserChoice | null {
  if (configured) {
    if (!fs.existsSync(configured)) throw new Error(`BROWSER_EXECUTABLE trỏ tới file không tồn tại: ${configured}`);
    return { executable: configured, mode: isHeadlessShell(configured) ? "headless-shell" : "chrome-for-testing" };
  }
  const shell = browsersDir ? findHeadlessShell(browsersDir) : null;
  if (shell) return { executable: shell, mode: "headless-shell" };
  const installed = (BROWSERS[process.platform] ?? []).find((candidate) => fs.existsSync(candidate));
  return installed ? { executable: installed, mode: "chrome-for-testing" } : null;
}

export interface RemotionRendererOptions {
  /** Folder for the cached bundle. */
  cacheDir: string;
  /** Folder searched for a downloaded headless shell. */
  browsersDir: string;
  browserExecutable: string;
  concurrency: number | null;
}

/**
 * Renders a timeline to an MP4 with Remotion. Uses an installed Chrome or Edge
 * when there is one, so nothing has to be downloaded; otherwise Remotion
 * fetches its own headless browser.
 *
 * Renders run one at a time: each one already uses every CPU core.
 */
export class RemotionRenderer implements VideoRenderer {
  private bundled: { fingerprint: string; serveUrl: Promise<string> } | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: RemotionRendererOptions) {}

  private bundle(): Promise<string> {
    // The composition imports the domain code of @studio/core, so both count.
    const fingerprint = sourceFingerprint(path.join(SOURCE_DIR, "composition")) + sourceFingerprint(path.resolve(SOURCE_DIR, "../../core/src/domain"));
    if (this.bundled?.fingerprint === fingerprint) return this.bundled.serveUrl;
    const outDir = path.join(this.options.cacheDir, `bundle-${fingerprint}`);
    const serveUrl = (async () => {
      if (fs.existsSync(path.join(outDir, "index.html"))) return outDir;
      const { bundle } = await import("@remotion/bundler");
      fs.rmSync(this.options.cacheDir, { recursive: true, force: true });
      const temp = `${outDir}.tmp`;
      await bundle({ entryPoint: ENTRY, outDir: temp, enableCaching: false });
      fs.renameSync(temp, outDir);
      return outDir;
    })();
    this.bundled = { fingerprint, serveUrl };
    serveUrl.catch(() => {
      this.bundled = null;
    });
    return serveUrl;
  }

  render(request: RenderRequest): Promise<void> {
    const job = this.queue.then(() => this.renderNow(request));
    this.queue = job.catch(() => undefined);
    return job;
  }

  private async renderNow(request: RenderRequest): Promise<void> {
    if (request.signal?.aborted) throw request.signal.reason;
    const { renderMedia, selectComposition, makeCancelSignal } = await import("@remotion/renderer");
    const serveUrl = await this.bundle();
    request.signal?.throwIfAborted();
    const media = await serveMedia(request.mediaRoot);
    const { cancelSignal, cancel } = makeCancelSignal();
    const onAbort = () => cancel();
    request.signal?.addEventListener("abort", onAbort, { once: true });

    const browser = findBrowser(this.options.browserExecutable, this.options.browsersDir);
    const browserOptions = browser ? { browserExecutable: browser.executable, chromeMode: browser.mode } : {};
    // Measured: a headless shell gets faster with one tab per CPU thread, a desktop Chrome does not.
    const concurrency = this.options.concurrency ?? (browser?.mode === "headless-shell" ? os.availableParallelism() : null);
    const inputProps = { timeline: request.timeline, mediaBase: media.url };
    const temp = `${request.outFile}.rendering.mp4`;
    try {
      request.signal?.throwIfAborted();
      fs.mkdirSync(path.dirname(request.outFile), { recursive: true });
      const composition = await selectComposition({ serveUrl, id: "Video", inputProps, logLevel: "error", ...browserOptions });
      request.signal?.throwIfAborted();
      await renderMedia({
        composition,
        serveUrl,
        inputProps,
        codec: "h264",
        // Visually clean at a size the upload sites accept quickly (Remotion's default is larger).
        crf: 21,
        x264Preset: "faster",
        outputLocation: temp,
        cancelSignal,
        logLevel: "error",
        concurrency,
        scale: request.scale ?? 1,
        onProgress: ({ progress }) => request.onProgress?.(progress),
        ...browserOptions,
      });
      request.signal?.throwIfAborted();
      fs.renameSync(temp, request.outFile);
    } catch (error) {
      fs.rmSync(temp, { force: true });
      if (request.signal?.aborted) throw request.signal.reason;
      throw error;
    } finally {
      request.signal?.removeEventListener("abort", onAbort);
      await media.close();
    }
  }
}
