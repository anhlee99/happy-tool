import type { FootageCandidate, FootageProvider, FootageQuery } from "@studio/core";
import { extensionOf, getJson } from "./http.ts";

interface VideoFile {
  link: string;
  width: number | null;
  height: number | null;
  file_type?: string;
}

interface Video {
  id: number;
  url: string;
  duration: number;
  user?: { name?: string };
  video_files: VideoFile[];
}

interface Photo {
  id: number;
  url: string;
  width: number;
  height: number;
  photographer?: string;
  alt?: string;
  src: { large2x?: string; large?: string; original: string };
}

/** Pexels page URLs end in a descriptive slug: /video/aerial-view-of-a-beach-1234/ */
export function slugWords(pageUrl: string): string {
  const slug = pageUrl.replace(/\/+$/, "").split("/").pop() ?? "";
  return slug.replace(/-?\d+$/, "").replace(/-/g, " ");
}

/** The file closest to full HD: big enough to look sharp, small enough to download quickly. */
export function pickPexelsFile(files: VideoFile[]): VideoFile | null {
  const usable = files.filter((file) => file.link && file.width && file.height && (file.file_type ?? "video/mp4").includes("mp4"));
  if (!usable.length) return null;
  const shortSide = (file: VideoFile) => Math.min(file.width!, file.height!);
  const atMostHd = usable.filter((file) => shortSide(file) <= 1080).sort((a, b) => shortSide(b) - shortSide(a));
  return atMostHd[0] ?? usable.sort((a, b) => shortSide(a) - shortSide(b))[0]!;
}

/** Pexels: large free stock library. Needs a free API key (PEXELS_API_KEY). */
export class PexelsFootage implements FootageProvider {
  readonly id = "pexels";
  readonly kinds = ["video", "image"] as const;
  readonly description = "Pexels: kho video và ảnh stock hiện đại, mạnh về con người, đời sống, công việc, thành phố, thiên nhiên, đồ ăn.";

  constructor(private readonly apiKey: string) {}

  unavailableReason(): string {
    return this.apiKey ? "" : "Chưa đặt PEXELS_API_KEY.";
  }

  async search(query: FootageQuery): Promise<FootageCandidate[]> {
    const params = new URLSearchParams({ query: query.query, orientation: query.orientation, per_page: String(Math.min(query.limit * 2, 30)) });
    const options = { headers: { Authorization: this.apiKey }, signal: query.signal };

    if (query.kind === "video") {
      const data = await getJson<{ videos?: Video[] }>(`https://api.pexels.com/videos/search?${params}`, options);
      const out: FootageCandidate[] = [];
      for (const video of data.videos ?? []) {
        if (video.duration < query.minSeconds) continue;
        const file = pickPexelsFile(video.video_files);
        if (!file) continue;
        out.push({
          provider: this.id, sourceId: String(video.id), kind: "video", url: file.link, extension: extensionOf(file.link, ".mp4"),
          width: file.width!, height: file.height!, seconds: video.duration, pageUrl: video.url, license: "Pexels License",
          attribution: "", title: video.user?.name ? `Video by ${video.user.name}` : "", keywords: slugWords(video.url),
        });
        if (out.length >= query.limit) break;
      }
      return out;
    }

    const data = await getJson<{ photos?: Photo[] }>(`https://api.pexels.com/v1/search?${params}`, options);
    return (data.photos ?? []).slice(0, query.limit).map((photo) => {
      const url = photo.src.large2x ?? photo.src.large ?? photo.src.original;
      return {
        provider: this.id, sourceId: String(photo.id), kind: "image" as const, url, extension: extensionOf(url, ".jpg"),
        width: photo.width, height: photo.height, seconds: 0, pageUrl: photo.url, license: "Pexels License",
        attribution: "", title: photo.photographer ? `Photo by ${photo.photographer}` : "", keywords: `${photo.alt ?? ""} ${slugWords(photo.url)}`,
      };
    });
  }
}
