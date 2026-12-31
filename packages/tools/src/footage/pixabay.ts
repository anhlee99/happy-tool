import type { FootageCandidate, FootageProvider, FootageQuery } from "@studio/core";
import { extensionOf, getJson } from "./http.ts";

interface Rendition {
  url: string;
  width: number;
  height: number;
}

interface VideoHit {
  id: number;
  pageURL: string;
  duration: number;
  tags?: string;
  user?: string;
  videos: Partial<Record<"large" | "medium" | "small" | "tiny", Rendition>>;
}

interface ImageHit {
  id: number;
  pageURL: string;
  largeImageURL: string;
  imageWidth: number;
  imageHeight: number;
  tags?: string;
  user?: string;
}

const ORIENTATION = { landscape: "horizontal", portrait: "vertical", square: "all" } as const;

/** Largest rendition whose short side is at most 1080, else the smallest available. */
export function pickPixabayRendition(videos: VideoHit["videos"]): Rendition | null {
  const all = (["large", "medium", "small", "tiny"] as const).map((name) => videos[name]).filter((item): item is Rendition => Boolean(item?.url && item.width && item.height));
  if (!all.length) return null;
  const shortSide = (item: Rendition) => Math.min(item.width, item.height);
  return all.filter((item) => shortSide(item) <= 1080).sort((a, b) => shortSide(b) - shortSide(a))[0] ?? all.sort((a, b) => shortSide(a) - shortSide(b))[0]!;
}

/** Pixabay: free stock video and images. Needs a free API key (PIXABAY_API_KEY). */
export class PixabayFootage implements FootageProvider {
  readonly id = "pixabay";
  readonly kinds = ["video", "image"] as const;
  readonly description = "Pixabay: kho video và ảnh stock, mạnh về thiên nhiên, động vật, cảnh quan, đồ vật, hình nền trừu tượng.";

  constructor(private readonly apiKey: string) {}

  unavailableReason(): string {
    return this.apiKey ? "" : "Chưa đặt PIXABAY_API_KEY.";
  }

  async search(query: FootageQuery): Promise<FootageCandidate[]> {
    const params = new URLSearchParams({ key: this.apiKey, q: query.query, per_page: String(Math.max(3, Math.min(query.limit * 2, 30))), safesearch: "true" });

    if (query.kind === "video") {
      const data = await getJson<{ hits?: VideoHit[] }>(`https://pixabay.com/api/videos/?${params}`, { signal: query.signal });
      const out: FootageCandidate[] = [];
      for (const hit of data.hits ?? []) {
        if (hit.duration < query.minSeconds) continue;
        const file = pickPixabayRendition(hit.videos);
        if (!file) continue;
        out.push({
          provider: this.id, sourceId: String(hit.id), kind: "video", url: file.url, extension: extensionOf(file.url, ".mp4"),
          width: file.width, height: file.height, seconds: hit.duration, pageUrl: hit.pageURL, license: "Pixabay Content License",
          attribution: "", title: hit.user ? `Video by ${hit.user}` : "", keywords: hit.tags ?? "",
        });
        if (out.length >= query.limit) break;
      }
      return out;
    }

    params.set("image_type", "photo");
    params.set("orientation", ORIENTATION[query.orientation]);
    const data = await getJson<{ hits?: ImageHit[] }>(`https://pixabay.com/api/?${params}`, { signal: query.signal });
    return (data.hits ?? []).slice(0, query.limit).map((hit) => ({
      provider: this.id, sourceId: String(hit.id), kind: "image" as const, url: hit.largeImageURL, extension: extensionOf(hit.largeImageURL, ".jpg"),
      width: hit.imageWidth, height: hit.imageHeight, seconds: 0, pageUrl: hit.pageURL, license: "Pixabay Content License",
      attribution: "", title: hit.user ? `Image by ${hit.user}` : "", keywords: hit.tags ?? "",
    }));
  }
}
