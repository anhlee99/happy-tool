import fs from "node:fs";
import path from "node:path";
import type { Channel, Project } from "./db/store.ts";

/**
 * Layout of the workspace folder, where all media lives:
 *
 *   workspace/
 *     .inbox/                       manual LLM requests
 *     _references/<id>/             frames sampled from reference videos
 *     <channel>/
 *       _assets/                    channel-wide files: music, logos, character sheets
 *       <project>/
 *         voice/                    narration takes, one per beat
 *         footage/                  downloaded or generated pictures and clips
 *         renders/                  finished videos
 *
 * The database stores paths relative to the workspace root, with forward
 * slashes, so the folder can be moved or synced as a whole.
 */
export class Storage {
  constructor(readonly root: string) {}

  get inboxDir(): string {
    return path.join(this.root, ".inbox");
  }

  referenceDir(id: string): string {
    return this.ensure(path.join(this.root, "_references", id));
  }

  channelAssetsDir(channel: Channel): string {
    return this.ensure(path.join(this.root, channel.slug, "_assets"));
  }

  projectDir(channel: Channel, project: Project, sub?: "voice" | "footage" | "renders"): string {
    return this.ensure(path.join(this.root, channel.slug, project.slug, sub ?? ""));
  }

  /** Converts an absolute path inside the workspace to the stored relative form. */
  relative(absolute: string): string {
    const rel = path.relative(this.root, absolute);
    if (rel.startsWith("..") || path.isAbsolute(rel)) throw new Error(`Đường dẫn nằm ngoài workspace: ${absolute}`);
    return rel.split(path.sep).join("/");
  }

  /** Resolves a stored relative path, refusing anything that escapes the workspace. */
  absolute(relative: string): string {
    const resolved = path.resolve(this.root, relative);
    const rel = path.relative(this.root, resolved);
    if (rel.startsWith("..") || path.isAbsolute(rel)) throw new Error(`Đường dẫn nằm ngoài workspace: ${relative}`);
    return resolved;
  }

  exists(relative: string): boolean {
    return fs.existsSync(this.absolute(relative));
  }

  private ensure(dir: string): string {
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }
}
