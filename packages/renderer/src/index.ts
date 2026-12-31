import path from "node:path";
import type { Studio } from "@studio/core";
import { FfmpegMedia } from "./media.ts";
import { RemotionRenderer } from "./render.ts";

export { decodeGrayPng, FfmpegMedia, findBinary, frameStats, parseSilences } from "./media.ts";
export { contentType, findBrowser, parseRange, RemotionRenderer } from "./render.ts";

/** Registers video rendering and media inspection on a studio. */
export function registerRenderer(studio: Studio): void {
  studio.tools.media = new FfmpegMedia();
  studio.tools.renderer = new RemotionRenderer({
    cacheDir: path.join(studio.config.root, ".cache", "remotion"),
    browsersDir: path.join(studio.config.dataDir, "browsers"),
    browserExecutable: studio.config.render.browserExecutable,
    concurrency: studio.config.render.concurrency,
  });
}
