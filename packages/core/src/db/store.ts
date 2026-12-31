import { createHash, randomBytes } from "node:crypto";
import type { Snapshot } from "../pipeline/stages/replay.ts";
import { artifactSchemas } from "../domain/artifacts.ts";
import { type ArtifactKind, type Blueprint, blueprintSchema, type Finding, type StyleKit, styleKitSchema, type TranscriptMetrics } from "../domain/index.ts";
import { processIsAlive } from "../util/process.ts";
import { slugify } from "../util/text.ts";
import { type Database, nowIso, type Row } from "./database.ts";

// ---------- Records ----------

export interface Channel {
  id: string;
  name: string;
  slug: string;
  platform: string;
  kit: StyleKit;
  createdAt: string;
  updatedAt: string;
}

export interface BlueprintRecord {
  hasFrames: boolean;
  id: string;
  name: string;
  sourceUrl: string;
  sourceTitle: string;
  transcript: string;
  metrics: TranscriptMetrics | null;
  data: Blueprint;
  findings: Finding[];
  author: "stage" | "user";
  runId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Project {
  id: string;
  channelId: string;
  title: string;
  slug: string;
  idea: string;
  targetSeconds: number;
  direction: string;
  blueprintId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Artifact<T = unknown> {
  id: string;
  projectId: string;
  kind: ArtifactKind;
  version: number;
  data: T;
  findings: Finding[];
  author: "stage" | "user";
  runId: string | null;
  basedOn: Partial<Record<ArtifactKind, string>>;
  createdAt: string;
}

export interface PromptVersion {
  hash: string;
  skillId: string;
  body: string;
  createdAt: string;
}

export type RunStatus = "running" | "ok" | "failed";

export interface Run {
  replayable: boolean;
  inputHash: string | null;
  id: string;
  skillId: string;
  promptHash: string;
  projectId: string | null;
  provider: string;
  model: string;
  variables: Record<string, string>;
  output: string | null;
  attempts: number;
  status: RunStatus;
  error: string | null;
  findings: Finding[];
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  rating: number | null;
  note: string;
  createdAt: string;
}

export interface LlmCallRecord {
  id: number;
  runId: string;
  attempt: number;
  messages: unknown;
  response: string | null;
  error: string | null;
  latencyMs: number;
  createdAt: string;
}

export type JobStatus = "queued" | "running" | "done" | "failed" | "cancelled";

export interface Job {
  id: string;
  stage: string;
  projectId: string | null;
  params: Record<string, unknown>;
  status: JobStatus;
  progress: number;
  message: string;
  result: unknown;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

// ---------- Helpers ----------

export function newId(prefix: string): string {
  return `${prefix}_${randomBytes(8).toString("base64url").replace(/[-_]/g, "x").toLowerCase()}`;
}

export function hashText(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

const json = (value: unknown) => JSON.stringify(value);
const parse = <T>(value: unknown, fallback: T): T => (typeof value === "string" && value ? (JSON.parse(value) as T) : fallback);
const str = (value: unknown) => (value === null || value === undefined ? "" : String(value));
const nullable = (value: unknown) => (value === null || value === undefined ? null : String(value));

export class NotFoundError extends Error {}
export class ConflictError extends Error {}

/** All reads and writes of persistent state. One method per query, no logic beyond mapping rows. */
export class Store {
  constructor(readonly db: Database) {}

  // ----- Channels -----

  private toChannel(row: Row): Channel {
    return {
      id: str(row.id), name: str(row.name), slug: str(row.slug), platform: str(row.platform),
      // Parsed on every read: a kit saved before a field existed gets that field's default.
      kit: styleKitSchema.parse(parse(row.kit, {})), createdAt: str(row.created_at), updatedAt: str(row.updated_at),
    };
  }

  createChannel(input: { name: string; platform: string; kit: StyleKit }): Channel {
    const id = newId("ch");
    const slug = this.uniqueSlug(slugify(input.name, "kenh"), (candidate) => !!this.db.get("SELECT 1 FROM channels WHERE slug = ?", candidate));
    const now = nowIso();
    this.db.run("INSERT INTO channels(id, name, slug, platform, kit, created_at, updated_at) VALUES (?,?,?,?,?,?,?)", id, input.name, slug, input.platform, json(input.kit), now, now);
    return this.channel(id);
  }

  updateChannel(id: string, patch: { name?: string; platform?: string; kit?: StyleKit }): Channel {
    const current = this.channel(id);
    this.db.run("UPDATE channels SET name = ?, platform = ?, kit = ?, updated_at = ? WHERE id = ?", patch.name ?? current.name, patch.platform ?? current.platform, json(patch.kit ?? current.kit), nowIso(), id);
    return this.channel(id);
  }

  channel(id: string): Channel {
    const row = this.db.get("SELECT * FROM channels WHERE id = ?", id);
    if (!row) throw new NotFoundError(`Không có kênh ${id}.`);
    return this.toChannel(row);
  }

  channels(): Channel[] {
    return this.db.all("SELECT * FROM channels ORDER BY created_at").map((row) => this.toChannel(row));
  }

  // ----- Blueprints -----

  private toBlueprint(row: Row): BlueprintRecord {
    return {
      id: str(row.id), name: str(row.name), hasFrames: Boolean(row.has_frames), sourceUrl: str(row.source_url), sourceTitle: str(row.source_title),
      transcript: str(row.transcript), metrics: parse<TranscriptMetrics | null>(row.metrics, null),
      data: blueprintSchema.parse(parse(row.data, {})), findings: parse<Finding[]>(row.findings, []),
      author: str(row.author) as "stage" | "user", runId: nullable(row.run_id),
      createdAt: str(row.created_at), updatedAt: str(row.updated_at),
    };
  }

  saveBlueprint(input: Omit<BlueprintRecord, "id" | "createdAt" | "updatedAt" | "name">): BlueprintRecord {
    const id = newId("bp");
    const now = nowIso();
    this.db.run(
      "INSERT INTO blueprints(has_frames, id, name, source_url, source_title, transcript, metrics, data, findings, author, run_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
      Number(input.hasFrames), id, input.data.name, input.sourceUrl, input.sourceTitle, input.transcript, input.metrics ? json(input.metrics) : null, json(input.data), json(input.findings), input.author, input.runId, now, now,
    );
    return this.blueprint(id);
  }

  updateBlueprint(id: string, data: Blueprint, findings: Finding[]): BlueprintRecord {
    this.blueprint(id);
    this.db.run("UPDATE blueprints SET name = ?, data = ?, findings = ?, author = 'user', updated_at = ? WHERE id = ?", data.name, json(data), json(findings), nowIso(), id);
    return this.blueprint(id);
  }

  deleteBlueprint(id: string): void {
    if (this.db.get("SELECT 1 FROM projects WHERE blueprint_id = ?", id)) {
      throw new ConflictError("Blueprint đang được một dự án sử dụng.");
    }
    this.db.run("DELETE FROM blueprints WHERE id = ?", id);
  }

  blueprint(id: string): BlueprintRecord {
    const row = this.db.get("SELECT * FROM blueprints WHERE id = ?", id);
    if (!row) throw new NotFoundError(`Không có blueprint ${id}.`);
    return this.toBlueprint(row);
  }

  blueprints(): BlueprintRecord[] {
    return this.db.all("SELECT * FROM blueprints ORDER BY created_at DESC").map((row) => this.toBlueprint(row));
  }

  // ----- Projects -----

  private toProject(row: Row): Project {
    return {
      id: str(row.id), channelId: str(row.channel_id), title: str(row.title), slug: str(row.slug), idea: str(row.idea),
      targetSeconds: Number(row.target_seconds), direction: str(row.direction), blueprintId: nullable(row.blueprint_id),
      createdAt: str(row.created_at), updatedAt: str(row.updated_at),
    };
  }

  createProject(input: { channelId: string; title: string; idea: string; targetSeconds: number; direction?: string; blueprintId?: string | null }): Project {
    this.channel(input.channelId);
    if (input.blueprintId) this.blueprint(input.blueprintId);
    const id = newId("pr");
    const slug = this.uniqueSlug(slugify(input.title, "du-an"), (candidate) => !!this.db.get("SELECT 1 FROM projects WHERE channel_id = ? AND slug = ?", input.channelId, candidate));
    const now = nowIso();
    this.db.run(
      "INSERT INTO projects(id, channel_id, title, slug, idea, target_seconds, direction, blueprint_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
      id, input.channelId, input.title, slug, input.idea, Math.round(input.targetSeconds), input.direction ?? "", input.blueprintId ?? null, now, now,
    );
    return this.project(id);
  }

  /** The slug is never changed: it names the project's folder on disk. */
  updateProject(id: string, patch: Partial<Pick<Project, "title" | "idea" | "targetSeconds" | "direction" | "blueprintId">>): Project {
    const current = this.project(id);
    const next = { ...current, ...patch };
    if (next.blueprintId) this.blueprint(next.blueprintId);
    this.db.run(
      "UPDATE projects SET title = ?, idea = ?, target_seconds = ?, direction = ?, blueprint_id = ?, updated_at = ? WHERE id = ?",
      next.title, next.idea, Math.round(next.targetSeconds), next.direction, next.blueprintId, nowIso(), id,
    );
    return this.project(id);
  }

  project(id: string): Project {
    const row = this.db.get("SELECT * FROM projects WHERE id = ?", id);
    if (!row) throw new NotFoundError(`Không có dự án ${id}.`);
    return this.toProject(row);
  }

  projects(channelId?: string): Project[] {
    const rows = channelId
      ? this.db.all("SELECT * FROM projects WHERE channel_id = ? ORDER BY created_at DESC", channelId)
      : this.db.all("SELECT * FROM projects ORDER BY created_at DESC");
    return rows.map((row) => this.toProject(row));
  }

  // ----- Artifacts -----

  private toArtifact<T>(row: Row): Artifact<T> {
    return {
      id: str(row.id), projectId: str(row.project_id), kind: str(row.kind) as ArtifactKind, version: Number(row.version),
      data: artifactSchemas[str(row.kind) as ArtifactKind].parse(parse(row.data, null)) as T, findings: parse<Finding[]>(row.findings, []), author: str(row.author) as "stage" | "user",
      runId: nullable(row.run_id), basedOn: parse(row.based_on, {}), createdAt: str(row.created_at),
    };
  }

  addArtifact<T>(input: { projectId: string; kind: ArtifactKind; data: T; findings: Finding[]; author: "stage" | "user"; runId?: string | null; basedOn?: Partial<Record<ArtifactKind, string>> }): Artifact<T> {
    return this.db.tx(() => {
      const id = newId("ar");
      const last = this.db.get<{ v: number | null }>("SELECT MAX(version) AS v FROM artifacts WHERE project_id = ? AND kind = ?", input.projectId, input.kind);
      const version = Number(last?.v ?? 0) + 1;
      this.db.run(
        "INSERT INTO artifacts(id, project_id, kind, version, data, findings, author, run_id, based_on, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
        id, input.projectId, input.kind, version, json(input.data), json(input.findings), input.author, input.runId ?? null, json(input.basedOn ?? {}), nowIso(),
      );
      this.db.run("UPDATE projects SET updated_at = ? WHERE id = ?", nowIso(), input.projectId);
      return this.artifact<T>(id);
    });
  }

  artifact<T = unknown>(id: string): Artifact<T> {
    const row = this.db.get("SELECT * FROM artifacts WHERE id = ?", id);
    if (!row) throw new NotFoundError(`Không có artifact ${id}.`);
    return this.toArtifact<T>(row);
  }

  latestArtifact<T = unknown>(projectId: string, kind: ArtifactKind): Artifact<T> | null {
    const row = this.db.get("SELECT * FROM artifacts WHERE project_id = ? AND kind = ? ORDER BY version DESC LIMIT 1", projectId, kind);
    return row ? this.toArtifact<T>(row) : null;
  }

  artifactVersions(projectId: string) {
    return this.db.all(
      "SELECT id, kind, version, author, created_at FROM artifacts WHERE project_id = ? ORDER BY kind, version DESC", projectId,
    ).map((row) => ({
      id: str(row.id), kind: str(row.kind), version: Number(row.version), author: str(row.author), createdAt: str(row.created_at),
    }));
  }

  artifacts(projectId: string, kind?: ArtifactKind): Artifact[] {
    const rows = kind
      ? this.db.all("SELECT * FROM artifacts WHERE project_id = ? AND kind = ? ORDER BY version DESC", projectId, kind)
      : this.db.all("SELECT * FROM artifacts WHERE project_id = ? ORDER BY kind, version DESC", projectId);
    return rows.map((row) => this.toArtifact(row));
  }

  // ----- Prompt versions and runs -----

  /** Records a prompt text if it is new and returns its hash. */
  savePromptVersion(skillId: string, body: string): string {
    const hash = hashText(`${skillId}\n${body}`);
    this.db.run("INSERT OR IGNORE INTO prompt_versions(hash, skill_id, body, created_at) VALUES (?,?,?,?)", hash, skillId, body, nowIso());
    return hash;
  }

  promptVersion(hash: string): PromptVersion {
    const row = this.db.get("SELECT * FROM prompt_versions WHERE hash = ?", hash);
    if (!row) throw new NotFoundError(`Không có phiên bản prompt ${hash}.`);
    return { hash: str(row.hash), skillId: str(row.skill_id), body: str(row.body), createdAt: str(row.created_at) };
  }

  /** Versions of a skill, newest first, with how many runs used each and their average rating. */
  promptVersions(skillId: string): Array<Omit<PromptVersion, "body"> & { runs: number; ok: number; rating: number | null }> {
    return this.db.all(
      `SELECT p.hash, p.skill_id, p.created_at, COUNT(r.id) AS runs, COALESCE(SUM(r.status = 'ok' AND NOT EXISTS (SELECT 1 FROM json_each(r.findings) f WHERE json_extract(f.value, '$.level') = 'error')), 0) AS ok, AVG(r.rating) AS rating
       FROM prompt_versions p LEFT JOIN runs r ON r.prompt_hash = p.hash
       WHERE p.skill_id = ? GROUP BY p.hash ORDER BY p.created_at DESC, p.rowid DESC`, skillId,
    ).map((row) => ({
      hash: str(row.hash), skillId: str(row.skill_id), createdAt: str(row.created_at),
      runs: Number(row.runs), ok: Number(row.ok), rating: row.rating === null ? null : Number(row.rating),
    }));
  }

  private toRun(row: Row): Run {
    return {
      id: str(row.id), skillId: str(row.skill_id), promptHash: str(row.prompt_hash), projectId: nullable(row.project_id),
      replayable: Boolean(row.snapshot),
      inputHash: row.snapshot ? hashText(json([row.skill_id, row.variables, row.snapshot])) : null,
      provider: str(row.provider), model: str(row.model), variables: parse(row.variables, {}), output: nullable(row.output),
      attempts: Number(row.attempts), status: str(row.status) as RunStatus, error: nullable(row.error),
      findings: parse<Finding[]>(row.findings, []), inputTokens: Number(row.input_tokens), outputTokens: Number(row.output_tokens),
      latencyMs: Number(row.latency_ms), rating: row.rating === null ? null : Number(row.rating), note: str(row.note), createdAt: str(row.created_at),
    };
  }

  snapshot(id: string): Snapshot | null {
    return parse(this.db.get("SELECT snapshot FROM runs WHERE id = ?", id)?.snapshot, null);
  }

  createRun(input: { snapshot?: Snapshot; skillId: string; promptHash: string; projectId: string | null; provider: string; variables: Record<string, string> }): Run {
    const id = newId("run");
    this.db.run(
      "INSERT INTO runs(snapshot, id, skill_id, prompt_hash, project_id, provider, variables, status, created_at) VALUES (?,?,?,?,?,?,?,'running',?)",
      input.snapshot ? json(input.snapshot) : null, id, input.skillId, input.promptHash, input.projectId, input.provider, json(input.variables), nowIso(),
    );
    return this.run(id);
  }

  finishRun(id: string, patch: { status: RunStatus; output: string | null; error: string | null; findings: Finding[]; attempts: number; model: string; inputTokens: number; outputTokens: number; latencyMs: number }): Run {
    this.db.run(
      "UPDATE runs SET status = ?, output = ?, error = ?, findings = ?, attempts = ?, model = ?, input_tokens = ?, output_tokens = ?, latency_ms = ? WHERE id = ?",
      patch.status, patch.output, patch.error, json(patch.findings), patch.attempts, patch.model, patch.inputTokens, patch.outputTokens, patch.latencyMs, id,
    );
    return this.run(id);
  }

  rateRun(id: string, rating: number | null, note: string): Run {
    this.run(id);
    this.db.run("UPDATE runs SET rating = ?, note = ? WHERE id = ?", rating, note, id);
    return this.run(id);
  }

  run(id: string): Run {
    const row = this.db.get("SELECT * FROM runs WHERE id = ?", id);
    if (!row) throw new NotFoundError(`Không có lần chạy ${id}.`);
    return this.toRun(row);
  }

  runs(filter: { skillId?: string; projectId?: string; limit?: number } = {}): Run[] {
    const where: string[] = [];
    const params: string[] = [];
    if (filter.skillId) { where.push("skill_id = ?"); params.push(filter.skillId); }
    if (filter.projectId) { where.push("project_id = ?"); params.push(filter.projectId); }
    const sql = `SELECT * FROM runs ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY created_at DESC, rowid DESC LIMIT ${Math.min(filter.limit ?? 100, 500)}`;
    return this.db.all(sql, ...params).map((row) => this.toRun(row));
  }

  addLlmCall(input: { runId: string; attempt: number; messages: unknown; response: string | null; error: string | null; latencyMs: number }): void {
    this.db.run(
      "INSERT INTO llm_calls(run_id, attempt, messages, response, error, latency_ms, created_at) VALUES (?,?,?,?,?,?,?)",
      input.runId, input.attempt, json(input.messages), input.response, input.error, input.latencyMs, nowIso(),
    );
  }

  llmCalls(runId: string): LlmCallRecord[] {
    return this.db.all("SELECT * FROM llm_calls WHERE run_id = ? ORDER BY id", runId).map((row) => ({
      id: Number(row.id), runId: str(row.run_id), attempt: Number(row.attempt), messages: parse(row.messages, []),
      response: nullable(row.response), error: nullable(row.error), latencyMs: Number(row.latency_ms), createdAt: str(row.created_at),
    }));
  }

  // ----- Jobs -----

  private toJob(row: Row): Job {
    return {
      id: str(row.id), stage: str(row.stage), projectId: nullable(row.project_id), params: parse(row.params, {}),
      status: str(row.status) as JobStatus, progress: Number(row.progress), message: str(row.message), result: parse(row.result, null),
      error: nullable(row.error), createdAt: str(row.created_at), startedAt: nullable(row.started_at), finishedAt: nullable(row.finished_at),
    };
  }

  createJob(input: { stage: string; projectId: string | null; params: Record<string, unknown> }): Job {
    const id = newId("job");
    this.db.run("INSERT INTO jobs(id, stage, project_id, params, status, pid, created_at) VALUES (?,?,?,?,'queued',?,?)", id, input.stage, input.projectId, json(input.params), process.pid, nowIso());
    return this.job(id);
  }

  updateJob(id: string, patch: Partial<Pick<Job, "status" | "progress" | "message" | "result" | "error" | "startedAt" | "finishedAt">>): Job {
    const current = this.job(id);
    const next = { ...current, ...patch };
    this.db.run(
      "UPDATE jobs SET status = ?, progress = ?, message = ?, result = ?, error = ?, started_at = ?, finished_at = ? WHERE id = ?",
      next.status, next.progress, next.message, next.result === null || next.result === undefined ? null : json(next.result), next.error, next.startedAt, next.finishedAt, id,
    );
    return this.job(id);
  }

  job(id: string): Job {
    const row = this.db.get("SELECT * FROM jobs WHERE id = ?", id);
    if (!row) throw new NotFoundError(`Không có tác vụ ${id}.`);
    return this.toJob(row);
  }

  jobs(filter: { projectId?: string; active?: boolean; limit?: number } = {}): Job[] {
    const where: string[] = [];
    const params: string[] = [];
    if (filter.projectId) { where.push("project_id = ?"); params.push(filter.projectId); }
    if (filter.active) where.push("status IN ('queued','running')");
    const sql = `SELECT * FROM jobs ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY created_at DESC, rowid DESC LIMIT ${Math.min(filter.limit ?? 50, 200)}`;
    return this.db.all(sql, ...params).map((row) => this.toJob(row));
  }

  /**
   * Marks unfinished jobs whose process no longer exists as failed, so they can
   * be started again. Jobs of other live processes are left alone. Returns how many.
   */
  failAbandonedJobs(reason: string, isAlive: (pid: number) => boolean = processIsAlive): number {
    let count = 0;
    for (const row of this.db.all<{ id: string; pid: number | null }>("SELECT id, pid FROM jobs WHERE status IN ('queued','running')")) {
      if (row.pid !== null && Number(row.pid) !== process.pid && isAlive(Number(row.pid))) continue;
      count += this.db.run("UPDATE jobs SET status = 'failed', error = ?, finished_at = ? WHERE id = ?", reason, nowIso(), row.id).changes;
    }
    return count;
  }

  private uniqueSlug(base: string, taken: (candidate: string) => boolean): string {
    if (!taken(base)) return base;
    for (let n = 2; ; n += 1) {
      const candidate = `${base}-${n}`;
      if (!taken(candidate)) return candidate;
    }
  }
}
