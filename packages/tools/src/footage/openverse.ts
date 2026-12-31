import type { FootageCandidate, FootageProvider, FootageQuery } from "@studio/core";
import { extensionOf, getJson, Throttle } from "./http.ts";

interface Result {
  id: string;
  title?: string;
  url: string;
  width?: number;
  height?: number;
  license: string;
  license_version?: string;
  creator?: string;
  attribution?: string;
  foreign_landing_url?: string;
  filetype?: string;
  tags?: Array<{ name?: string }>;
}

const ASPECT = { landscape: "wide", portrait: "tall", square: "square" } as const;

/**
 * Openverse: openly licensed images aggregated from Flickr, museums and others.
 * No key needed (anonymous use is rate limited). Images only.
 */
export class OpenverseFootage implements FootageProvider {
  readonly id = "openverse";
  readonly kinds = ["image"] as const;
  readonly description = "Openverse: ảnh tĩnh giấy phép mở từ Flickr và bảo tàng, đa dạng chủ đề, chất lượng không đều.";

  private readonly throttle = new Throttle(350);

  unavailableReason(): string {
    return "";
  }

  async search(query: FootageQuery): Promise<FootageCandidate[]> {
    if (query.kind !== "image") return [];
    const params = new URLSearchParams({
      q: query.query,
      // Licenses that allow commercial use and modification.
      license_type: "commercial,modification",
      page_size: String(Math.min(query.limit * 2, 20)),
      aspect_ratio: ASPECT[query.orientation],
      size: "large",
      mature: "false",
    });
    const data = await this.throttle.run(() => getJson<{ results?: Result[] }>(`https://api.openverse.org/v1/images/?${params}`, { signal: query.signal }));
    return (data.results ?? [])
      .filter((item) => item.url && /^(jpe?g|png|webp)?$/.test(item.filetype ?? ""))
      .slice(0, query.limit)
      .map((item) => {
        const license = `${item.license.toUpperCase()}${item.license_version ? ` ${item.license_version}` : ""}`;
        const free = /cc0|pdm/i.test(item.license);
        return {
          provider: this.id, sourceId: item.id, kind: "image" as const, url: item.url, extension: extensionOf(item.url, ".jpg"),
          width: item.width ?? 0, height: item.height ?? 0, seconds: 0, pageUrl: item.foreign_landing_url ?? "", license,
          attribution: free ? "" : (item.attribution ?? `"${item.title ?? "Untitled"}" — ${item.creator ?? "unknown"}, ${license}`).replace(/\s*To view a copy.*$/i, ""),
          title: item.title ?? "",
          keywords: `${item.title ?? ""} ${(item.tags ?? []).map((tag) => tag.name ?? "").join(" ")}`,
        };
      });
  }
}
