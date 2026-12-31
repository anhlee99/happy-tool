import fs from "node:fs";
import path from "node:path";
import { renderTemplate, templateVariables } from "./template.ts";

/**
 * A skill is one prompt file: `skills/<stage>/<name>.md`, id `<stage>.<name>`.
 *
 *   ---
 *   title: ...
 *   description: ...
 *   ---
 *   ## system
 *   ...
 *   ## user
 *   ...
 *
 * Files are the single source of truth for the active prompt and are read on
 * every use, so an edit takes effect on the next run. Every text that is
 * actually used is also stored in the database by hash (see Store.savePromptVersion).
 */
export interface Skill {
  id: string;
  stage: string;
  title: string;
  description: string;
  /** Whole file content. This is what gets versioned. */
  body: string;
  system: string;
  user: string;
  variables: string[];
}

export class SkillError extends Error {}

const ID = /^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/;

export function parseSkill(id: string, body: string): Skill {
  const normalized = body.replace(/\r\n/g, "\n");
  const front = /^---\n([\s\S]*?)\n---\n/.exec(normalized);
  const meta: Record<string, string> = {};
  for (const line of (front?.[1] ?? "").split("\n")) {
    const colon = line.indexOf(":");
    if (colon > 0) meta[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
  }
  const rest = front ? normalized.slice(front[0].length) : normalized;
  const systemAt = rest.search(/^## system[ \t]*$/m);
  const userAt = rest.search(/^## user[ \t]*$/m);
  if (systemAt < 0 || userAt < 0 || userAt < systemAt) {
    throw new SkillError(`Skill ${id} phải có hai phần theo thứ tự: một dòng "## system" rồi một dòng "## user".`);
  }
  const system = rest.slice(systemAt, userAt).replace(/^## system[ \t]*\n?/, "").trim();
  const user = rest.slice(userAt).replace(/^## user[ \t]*\n?/, "").trim();
  if (!system || !user) throw new SkillError(`Skill ${id}: phần system và user không được để trống.`);
  return {
    id,
    stage: id.split(".")[0]!,
    title: meta.title || id,
    description: meta.description || "",
    body: normalized,
    system,
    user,
    variables: templateVariables(`${system}\n${user}`),
  };
}

export class Skills {
  constructor(private readonly dir: string) {}

  private file(id: string): string {
    if (!ID.test(id)) throw new SkillError(`Tên skill không hợp lệ: ${id}`);
    const [stage, name] = id.split(".");
    return path.join(this.dir, stage!, `${name}.md`);
  }

  get(id: string): Skill {
    const file = this.file(id);
    if (!fs.existsSync(file)) throw new SkillError(`Không có skill ${id} (${path.relative(process.cwd(), file)}).`);
    return parseSkill(id, fs.readFileSync(file, "utf8"));
  }

  list(): Skill[] {
    if (!fs.existsSync(this.dir)) return [];
    const skills: Skill[] = [];
    for (const stage of fs.readdirSync(this.dir, { withFileTypes: true })) {
      if (!stage.isDirectory()) continue;
      for (const file of fs.readdirSync(path.join(this.dir, stage.name))) {
        if (file.endsWith(".md")) skills.push(this.get(`${stage.name}.${file.slice(0, -3)}`));
      }
    }
    return skills.sort((a, b) => a.id.localeCompare(b.id));
  }

  /** Validates and writes a new prompt text. Returns the parsed skill. */
  save(id: string, body: string): Skill {
    const skill = parseSkill(id, body.endsWith("\n") ? body : body + "\n");
    const file = this.file(id);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, skill.body.endsWith("\n") ? skill.body : `${skill.body}\n`, "utf8");
    return skill;
  }
}

export function renderSkill(skill: Skill, variables: Record<string, string>): { system: string; user: string } {
  return { system: renderTemplate(skill.system, variables), user: renderTemplate(skill.user, variables) };
}
