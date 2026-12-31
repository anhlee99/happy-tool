import { setTimeout as delay } from "node:timers/promises";
import type { FootageCandidate, FootageProvider, FootageQuery } from "@studio/core";
import { extensionOf, getJson, stripHtml, Throttle } from "./http.ts";

interface Derivative {
  src: string;
  type?: string;
  width?: number;
  height?: number;
  transcodekey?: string;
}

interface MediaInfo {
  url: string;
  descriptionurl: string;
  width: number;
  height: number;
  duration?: number;
  mime?: string;
  thumburl?: string;
  thumbwidth?: number;
  thumbheight?: number;
  derivatives?: Derivative[];
  extmetadata?: Record<string, { value: string }>;
}

interface Page {
  pageid: number;
  title: string;
  index?: number;
  videoinfo?: MediaInfo[];
  imageinfo?: MediaInfo[];
}

interface ApiResponse {
  query?: { pages?: Record<string, Page> };
  /** MediaWiki reports failures inside a 200 response. */
  error?: { code?: string; info?: string };
}

const BUSY_TRIES = 3;

const TARGET_HEIGHT = 1080;

/** The transcode closest to full HD without exceeding it much. Originals can be multi-gigabyte. */
export function pickDerivative(info: MediaInfo): { url: string; width: number; height: number } {
  const options = (info.derivatives ?? [])
    .filter((item) => item.src && item.height && item.width && /webm|mp4/.test(item.type ?? item.src))
    .map((item) => ({ url: item.src, width: item.width!, height: item.height! }));
  if (!options.length) return { url: info.url, width: info.width, height: info.height };
  const fits = options.filter((item) => Math.min(item.width, item.height) <= TARGET_HEIGHT).sort((a, b) => b.height * b.width - a.height * a.width);
  return fits[0] ?? options.sort((a, b) => a.height * a.width - b.height * b.width)[0]!;
}

/** Title, description and categories as plain words, for judging relevance. */
function describe(info: MediaInfo, title: string): string {
  const meta = info.extmetadata ?? {};
  const name = title.replace(/^File:/, "").replace(/\.[a-z0-9]+$/i, "").replace(/[_-]+/g, " ");
  return stripHtml(`${name} ${meta.ImageDescription?.value ?? ""} ${meta.Categories?.value ?? ""}`).slice(0, 600);
}

function credit(info: MediaInfo, title: string): { license: string; attribution: string } {
  const meta = info.extmetadata ?? {};
  const license = meta.LicenseShortName?.value ?? "";
  const artist = stripHtml(meta.Artist?.value ?? "").slice(0, 80);
  const publicDomain = /public domain|cc0|pd/i.test(license);
  const name = title.replace(/^File:/, "").replace(/\.[a-z0-9]+$/i, "");
  return { license, attribution: publicDomain ? "" : `"${name}"${artist ? ` — ${artist}` : ""}, ${license}, Wikimedia Commons` };
}

/**
 * Wikimedia Commons: free videos and images with clear licenses, no API key.
 * Coverage is encyclopedic (nature, places, science, history) rather than
 * lifestyle stock, so it works best as a fallback behind Pexels or Pixabay.
 */
export class WikimediaFootage implements FootageProvider {
  readonly id = "wikimedia";
  readonly kinds = ["video", "image"] as const;
  readonly description = "Wikimedia Commons: video và ảnh tư liệu kiểu bách khoa, mạnh về thiên nhiên, thiên văn, địa danh, động vật, khoa học, lịch sử. Yếu về cảnh đời sống dàn dựng (văn phòng, người mẫu, cảm xúc).";

  private unavailableUntil = 0;
  private readonly throttle = new Throttle(350);

  unavailableReason(): string {
    return "";
  }

  async search(query: FootageQuery): Promise<FootageCandidate[]> {
    query.signal?.throwIfAborted();
    const video = query.kind === "video";
    const params = new URLSearchParams({
      action: "query",
      format: "json",
      generator: "search",
      gsrnamespace: "6",
      gsrlimit: String(Math.min(query.limit * 3, 30)),
      gsrsearch: `${query.query} filetype:${video ? "video" : "bitmap"}`,
      prop: video ? "videoinfo" : "imageinfo",
    });
    if (video) params.set("viprop", "url|size|mime|derivatives|extmetadata");
    else {
      params.set("iiprop", "url|size|mime|extmetadata");
      params.set("iiurlwidth", "1920");
    }
    let data: ApiResponse = {};
    for (let attempt = 1; attempt <= BUSY_TRIES; attempt += 1) {
      data = await this.throttle.run(async () => {
        query.signal?.throwIfAborted();
        if (Date.now() < this.unavailableUntil) throw new Error("Wikimedia đang bận, tạm chuyển nguồn.");
        const result = await getJson<ApiResponse>(`https://commons.wikimedia.org/w/api.php?${params}`, { signal: query.signal });
        if (attempt === BUSY_TRIES && /busy|ratelimit/i.test(result.error?.code ?? "")) this.unavailableUntil = Date.now() + 30_000;
        return result;
      });
      if (!data.error) break;
      // The search backend sheds load with a "too busy" error: wait and ask again.
      if (!/busy|ratelimit/i.test(data.error.code ?? "") || attempt === BUSY_TRIES) {
        throw new Error(`Wikimedia: ${data.error.info ?? data.error.code ?? "lỗi không rõ"}`);
      }
      await delay(attempt * 1500, undefined, { signal: query.signal });
    }
    const pages = Object.values(data.query?.pages ?? {}).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));

    const out: FootageCandidate[] = [];
    for (const page of pages) {
      const info = (video ? page.videoinfo : page.imageinfo)?.[0];
      if (!info?.url) continue;
      const { license, attribution } = credit(info, page.title);
      // Skip anything that forbids commercial use or changes: a video edit is a derivative work.
      if (/\b(nc|nd)\b/i.test(license) || !license) continue;
      if (video) {
        const seconds = info.duration ?? 0;
        if (seconds < query.minSeconds) continue;
        const pick = pickDerivative(info);
        out.push({
          provider: this.id, sourceId: String(page.pageid), kind: "video", url: pick.url, extension: extensionOf(pick.url, ".webm"),
          width: pick.width, height: pick.height, seconds, pageUrl: info.descriptionurl, license, attribution, title: page.title,
          keywords: describe(info, page.title),
        });
      } else {
        if (!/jpeg|png|webp/.test(info.mime ?? "")) continue;
        if (Math.min(info.width, info.height) < 600) continue;
        const scaled = info.thumburl && info.thumbwidth && info.thumbheight;
        out.push({
          provider: this.id, sourceId: String(page.pageid), kind: "image", url: scaled ? info.thumburl! : info.url,
          extension: extensionOf(scaled ? info.thumburl! : info.url, ".jpg"),
          width: scaled ? info.thumbwidth! : info.width, height: scaled ? info.thumbheight! : info.height, seconds: 0,
          pageUrl: info.descriptionurl, license, attribution, title: page.title, keywords: describe(info, page.title),
        });
      }
      if (out.length >= query.limit) break;
    }
    return out;
  }
}
