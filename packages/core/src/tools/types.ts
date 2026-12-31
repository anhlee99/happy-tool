import type { Finding, Timeline } from "../domain/index.ts";

/**
 * Contracts for everything outside the language model that a stage can use.
 * Stages depend only on these interfaces. Concrete tools live in @studio/tools
 * and @studio/renderer and are registered at startup (see Tools below).
 */

// ---------- Reference videos ----------

export interface TranscriptSegment {
  /** Seconds from the start of the video. */
  start: number;
  duration: number;
  text: string;
}

export interface Reference {
  url: string;
  title: string;
  author: string;
  durationSec: number;
  description: string;
  language: string;
  segments: TranscriptSegment[];
  /** Local image files sampled from the video, in time order. May be empty. */
  frames: string[];
}

export interface ReferenceSource {
  readonly id: string;
  canHandle(url: string): boolean;
  /** `workDir` is where frame images may be written. */
  fetch(url: string, options: { workDir: string; language: string; signal?: AbortSignal }): Promise<Reference>;
}

// ---------- Voice ----------

export interface TtsRequest {
  text: string;
  /** Voice name. Empty uses the provider's default. */
  voice: string;
  /** 1 = normal speed. */
  speed: number;
  /** Output path without extension. The provider adds its own. */
  outBase: string;
  signal?: AbortSignal;
}

export interface TtsResult {
  file: string;
  seconds: number;
  voice: string;
}

export interface TtsProvider {
  readonly id: string;
  readonly defaultVoice?: string;
  readonly voices?: string[];
  unavailableReason?(): string;
  validate?(text: string, speed: number, voice: string): string;
  close?(): void;
  synthesize(request: TtsRequest): Promise<TtsResult>;
}

export interface ImageRequest {
  prompt: string;
  aspect: string;
  /** Absolute paths validated by the stage, in prompt order. */
  references: string[];
  signal: AbortSignal;
}

/** Providers return bytes, never a URL. The studio normalizes and versions the file. */
export interface ImageGenerator {
  readonly id: string;
  generate(request: ImageRequest): Promise<File>;
}

// ---------- Footage ----------

export interface FootageQuery {
  query: string;
  kind: "video" | "image";
  orientation: "landscape" | "portrait" | "square";
  /** Shortest acceptable video, in seconds. */
  minSeconds: number;
  limit: number;
  signal?: AbortSignal;
}

export interface FootageCandidate {
  provider: string;
  /** Provider's id for the item. */
  sourceId: string;
  kind: "video" | "image";
  /** Direct file URL to download. */
  url: string;
  /** File extension including the dot, e.g. ".mp4". */
  extension: string;
  width: number;
  height: number;
  /** 0 for images or when unknown. */
  seconds: number;
  /** Page a person can open to see the item. */
  pageUrl: string;
  license: string;
  /** Credit line required by the license. Empty when none is required. */
  attribution: string;
  title: string;
  /**
   * Whatever words the source has about the item (title, tags, description),
   * used to judge whether it really matches the search. Empty when unknown.
   */
  keywords: string;
}

export interface FootageProvider {
  readonly id: string;
  /** Kinds this source can return. */
  readonly kinds: ReadonlyArray<"video" | "image">;
  /**
   * One line telling the storyboard model what this source is good for, so it
   * plans pictures that can actually be found.
   */
  readonly description: string;
  /** Empty string when usable, else the reason it is not (e.g. missing API key). */
  unavailableReason(): string;
  search(query: FootageQuery): Promise<FootageCandidate[]>;
}

// ---------- Media inspection and rendering ----------

export interface MediaInfo {
  seconds: number;
  width: number;
  height: number;
  hasVideo: boolean;
  hasAudio: boolean;
}

/** Inspecting and converting media files. Implemented with ffmpeg in @studio/renderer. */
export interface MediaTools {
  changeTempo(source: string, file: string, speed: number): Promise<void>;
  probe(file: string): Promise<MediaInfo>;
  /** Writes a JPEG copy whose longer side is at most `maxSide` pixels. */
  shrinkImage(source: string, target: string, maxSide: number): Promise<void>;
  /**
   * Writes an H.264 MP4 copy without sound, at most `maxHeight` pixels tall and
   * `maxSeconds` long. Every clip then decodes the same fast way when rendering.
   */
  shrinkVideo(source: string, target: string, options: { maxHeight: number; maxSeconds: number; startSeconds: number }): Promise<void>;
  /** Automatic review of a finished render against its timeline. */
  reviewRender(file: string, timeline: Timeline): Promise<Finding[]>;
}

export interface RenderRequest {
  timeline: Timeline;
  /** Folder that the timeline's relative media paths resolve against. */
  mediaRoot: string;
  outFile: string;
  /** Output size as a fraction of the timeline's size. 0.5 renders a quick half-size draft. */
  scale?: number;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

export interface VideoRenderer {
  render(request: RenderRequest): Promise<void>;
}

// ---------- Registry ----------

export class Registry<T extends { readonly id: string }> {
  private readonly items = new Map<string, T>();

  constructor(private readonly what: string) {}

  register(item: T): this {
    this.items.set(item.id, item);
    return this;
  }

  get(id: string): T {
    const item = this.items.get(id);
    if (!item) throw new Error(`Không có ${this.what} "${id}". Đang có: ${[...this.items.keys()].join(", ") || "(trống)"}.`);
    return item;
  }

  has(id: string): boolean {
    return this.items.has(id);
  }

  all(): T[] {
    return [...this.items.values()];
  }
}

/** Everything a stage can reach besides the model. Empty by default: the host registers tools. */
export class Tools {
  readonly references = new Registry<ReferenceSource>("nguồn tham chiếu");
  readonly images = new Registry<ImageGenerator>("công cụ tạo ảnh");
  readonly tts = new Registry<TtsProvider>("giọng đọc");
  readonly footage = new Registry<FootageProvider>("nguồn footage");
  media: MediaTools | null = null;
  renderer: VideoRenderer | null = null;
}
