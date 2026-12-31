import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import {
  LlmError, type CompletionRequest, type FootageProvider, loadConfig, type LlmProvider, messageText, speechUnits, type Script, Studio, type TtsProvider,
} from "@studio/core";
import { createApp } from "./app.ts";

/**
 * Drives the whole pipeline through the HTTP API with stand-ins for everything
 * outside the process: a scripted model, a fake voice and a fake footage
 * source. The real prompts in skills/ are rendered, so a prompt that uses an
 * unknown variable fails here.
 */

const SENTENCE = "Bầu trời xanh vì ánh sáng xanh bị không khí tán xạ mạnh hơn mọi màu khác.";

class ScriptedModel implements LlmProvider {
  readonly id = "scripted";
  readonly prompts: string[] = [];
  /** Replies to hand out before falling back to the well-formed defaults. */
  queue: string[] = [];

  constructor(private readonly studio: () => Studio) {}

  async complete(request: CompletionRequest) {
    this.prompts.push(request.messages.map(messageText).join("\n"));
    const text = this.queue.shift() ?? this.reply(request);
    return { text, model: "scripted-1", inputTokens: 10, outputTokens: 20 };
  }

  private reply(request: CompletionRequest): string {
    if (request.purpose === "script.write") {
      // 20 sentences of 16 words: about 320 words, inside the budget for 75 seconds.
      return JSON.stringify({ title: "Vì sao trời xanh", sections: [{ name: "Mở", lines: [{ text: Array(6).fill(SENTENCE).join(" ") }] }, { name: "Thân", lines: [{ text: Array(14).fill(SENTENCE).join(" ") }] }] });
    }
    if (request.purpose === "storyboard.plan") {
      const store = this.studio().store;
      const script = store.latestArtifact<Script>(store.projects()[0]!.id, "script")!.data;
      const beats = speechUnits(script).map((unit, index) => ({
        from: unit.n, to: unit.n,
        visual: index === 0 ? { kind: "text", description: "thẻ chữ" } : { kind: "footage", description: "trời", query: `sky clouds ${index}` },
        onScreenText: index === 0 ? "Trời xanh" : "",
      }));
      return `Đây là storyboard:\n${JSON.stringify({ beats })}`;
    }
    if (request.purpose === "extract.blueprint") {
      return JSON.stringify({
        name: "Giải thích", summary: "Hỏi rồi đáp.",
        content: { structure: [{ name: "a", percent: 30 }, { name: "b", percent: 40 }, { name: "c", percent: 30 }] },
        scriptTemplate: [{ section: "a", percent: 30 }, { section: "b", percent: 40 }, { section: "c", percent: 30 }],
        recipe: ["1", "2", "3", "4"], unknowns: ["hình ảnh"],
        evidence: [{ claim: "x", quote: "bầu trời xanh" }, { claim: "y", quote: "ánh sáng xanh" }, { claim: "z", quote: "tán xạ mạnh hơn" }],
      });
    }
    throw new Error(`no scripted reply for ${request.purpose}`);
  }
}

let dir: string;
let fileServer: http.Server;
let studio: Studio;
let model: ScriptedModel;
let request: (method: string, url: string, body?: unknown) => Promise<{ status: number; body: any }>;

before(async () => {
  // Stands in for a footage site: every download gets a few bytes.
  fileServer = http.createServer((_req, res) => res.end("not really a video"));
  await new Promise<void>((resolve) => fileServer.listen(0, "127.0.0.1", resolve));
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-test-"));
  const config = loadConfig({}, {});
  fs.cpSync(config.skillsDir, path.join(dir, "skills"), { recursive: true });
  studio = new Studio({ ...config, skillsDir: path.join(dir, "skills"), dataDir: dir, dbPath: path.join(dir, "db.sqlite"), workspaceDir: path.join(dir, "workspace"), trustSystemCa: false, llm: { ...config.llm, provider: "scripted", retries: 0 }, tts: { ...config.tts, provider: "fake" }, footage: { ...config.footage, providers: ["fake"] } });
  model = new ScriptedModel(() => studio);
  studio.llm.register("scripted", () => model);

  const voice: TtsProvider = {
    id: "fake",
    async synthesize({ text, outBase }) {
      fs.writeFileSync(`${outBase}.wav`, "RIFF");
      return { file: `${outBase}.wav`, seconds: text.split(/\s+/).length / 4.6, voice: "fake" };
    },
  };
  const footage: FootageProvider = {
    id: "fake", kinds: ["video"], description: "Fake: mọi thứ.",
    unavailableReason: () => "",
    async search({ query }) {
      return [{ provider: "fake", sourceId: query, kind: "video", url: `http://127.0.0.1:${(fileServer.address() as AddressInfo).port}/clip.mp4`, extension: ".mp4", width: 1920, height: 1080, seconds: 12, pageUrl: "", license: "CC0", attribution: "", title: query, keywords: query }];
    },
  };
  studio.tools.tts.register(voice);
  studio.tools.footage.register(footage);

  const app = createApp(studio, { webDir: path.join(dir, "web"), allowedHosts: ["localhost"] });
  request = async (method, url, body) => {
    const response = await app.request(`http://localhost${url}`, { method, headers: { "content-type": "application/json", host: "localhost" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, body: text && response.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text };
  };
});

after(async () => {
  fileServer.close();
  await studio.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function runJob(stage: string, params: Record<string, unknown>) {
  const started = await request("POST", "/api/jobs", { stage, params });
  assert.equal(started.status, 202, JSON.stringify(started.body));
  return studio.jobs.wait(started.body.id);
}

test("the API carries a project from idea to timeline, recording prompts and runs", async () => {
  const channel = await request("POST", "/api/channels", { name: "Kênh Thử", kit: { aspect: "9:16", palette: { accent: "#ff0000" } } });
  assert.equal(channel.status, 201);
  assert.equal(channel.body.kit.aspect, "9:16");
  assert.equal(channel.body.kit.palette.background, "#0f172a", "missing kit fields get defaults");

  // Extract: the transcript is measured by code and the quotes are verified.
  const extract = await runJob("extract", { transcript: `0:00\n${SENTENCE}\n0:05\n${SENTENCE}`, title: "Mẫu" });
  assert.equal(extract.status, "done", extract.error ?? "");
  const blueprintId = (extract.result as { blueprintId: string }).blueprintId;
  assert.match(model.prompts.at(-1)!, /Tốc độ nói: \d+ từ\/phút/);

  const project = await request("POST", "/api/projects", { channelId: channel.body.id, title: "Trời xanh", idea: "Vì sao trời xanh", targetSeconds: 75, blueprintId });
  assert.equal(project.status, 201);
  const id = project.body.id as string;

  // Script: a first reply that is far too short is sent back with the exact word target.
  model.queue = [JSON.stringify({ title: "Ngắn", sections: [{ name: "a", lines: [{ text: SENTENCE }] }] })];
  const script = await runJob("script", { projectId: id });
  assert.equal(script.status, "done", script.error ?? "");
  assert.match(model.prompts.at(-1)!, /viết thêm khoảng \d+ từ/);
  let view = (await request("GET", `/api/projects/${id}`)).body;
  assert.equal(view.latest.script.data.title, "Vì sao trời xanh");
  assert.equal(view.latest.script.findings.filter((f: any) => f.level === "error").length, 0);
  const runs = (await request("GET", `/api/runs?projectId=${id}`)).body;
  assert.equal(runs[0].attempts, 2);
  assert.equal(runs[0].status, "ok");

  const original = studio.store.run(runs[0].id);
  studio.store.updateProject(id, { idea: "Ý tưởng đã thay đổi" });
  const replay = await runJob("replay", { runId: original.id });
  assert.equal(replay.status, "done", replay.error ?? "");
  assert.deepEqual(studio.store.run((replay.result as { runId: string }).runId).variables, original.variables);
  assert.equal(studio.store.latestArtifact(id, "script")!.version, 1);
  assert.equal(studio.store.blueprint(blueprintId).hasFrames, false);

  // Storyboard, then a hand edit that breaks coverage is saved with an error finding.
  const board = await runJob("storyboard", { projectId: id });
  assert.equal(board.status, "done", board.error ?? "");
  view = (await request("GET", `/api/projects/${id}`)).body;
  const beats = view.latest.storyboard.data.beats;
  assert.equal(beats.length, 20);
  assert.equal(view.latest.storyboard.findings.filter((f: any) => f.level === "error").length, 0);
  const edited = await request("POST", `/api/projects/${id}/storyboard`, { beats: beats.slice(1) });
  assert.equal(edited.status, 201);
  assert.ok(edited.body.findings.some((f: any) => f.code === "storyboard.coverage"));
  assert.equal(edited.body.version, 2);
  // Put the good one back as version 3.
  assert.equal((await request("POST", `/api/projects/${id}/storyboard`, { beats })).body.version, 3);

  // Assets with the fake tools, then the timeline without rendering.
  const assets = await runJob("assets", { projectId: id });
  assert.equal(assets.status, "done", assets.error ?? "");
  view = (await request("GET", `/api/projects/${id}`)).body;
  const plan = view.latest.assets.data.beats;
  assert.equal(plan.filter((item: any) => item.voice).length, 20);
  assert.equal(plan.filter((item: any) => item.visual).length, 19, "the text card needs no footage");
  assert.equal(new Set(plan.filter((item: any) => item.visual).map((item: any) => item.visual.sourceId)).size, 19, "no clip is used twice");
  assert.ok(view.channel.kit.voice.measured.wordsPerMinute > 250, "the voice speed is measured and stored on the channel");

  const compose = await runJob("compose", { projectId: id, render: false });
  assert.equal(compose.status, "done", compose.error ?? "");
  view = (await request("GET", `/api/projects/${id}`)).body;
  const timeline = view.latest.timeline.data;
  assert.equal(timeline.width, 1080);
  assert.equal(timeline.height, 1920);
  assert.equal(timeline.clips.length, 20);
  assert.equal(timeline.clips[0].visual.type, "text");
  assert.equal(timeline.clips[1].visual.type, "video");
  assert.equal(timeline.kit.palette.accent, "#ff0000");

  const boardId = view.latest.storyboard.id;
  const cut = [{ beatId: "b03", holdSeconds: 0.5 }, { beatId: "b01", holdSeconds: 1 }];
  const editedCut = await runJob("compose", { projectId: id, boardId, cut, render: false });
  assert.equal(editedCut.status, "done");
  const preview = (await request("GET", `/api/projects/${id}`)).body.latest.timeline.data;
  assert.deepEqual(preview.cut, cut);
  assert.equal(preview.clips[1].startFrame, preview.clips[0].voice.durationFrames + 15);
  assert.equal(preview.clips[1].durationFrames, preview.clips[1].voice.durationFrames + 30);
  assert.equal(preview.clips[0].transition, "cut");
  assert.ok(preview.captions.every((line: any) => line.endFrame <= preview.clips[1].startFrame));
  const duplicate = await runJob("compose", { projectId: id, boardId, cut: [...cut,cut[0]], render:false });
  assert.equal(duplicate.status, "failed");

  // A changed storyboard makes the old assets stale, and compose says so.
  await request("POST", `/api/projects/${id}/storyboard`, { beats });
  const stale = await runJob("compose", { projectId: id, render: false });
  assert.equal(stale.status, "failed");
  assert.match(stale.error ?? "", /Storyboard đã thay đổi/);

  // Running assets again reuses every voice take and clip.
  const again = await runJob("assets", { projectId: id });
  assert.equal(again.status, "done");
  const second = (await request("GET", `/api/projects/${id}`)).body.latest.assets.data.beats;
  assert.deepEqual(second.map((item: any) => item.voice.path), plan.map((item: any) => item.voice.path));
});

test("editing a skill creates a new prompt version and old runs keep pointing at the old one", async () => {
  const before = (await request("GET", "/api/skills/script.write")).body;
  assert.ok(before.versions.some((version: any) => version.hash === before.currentHash && version.runs >= 1));

  const bad = await request("PUT", "/api/skills/script.write", { body: "no sections here" });
  assert.equal(bad.status, 422);

  const original = fs.readFileSync(path.join(studio.config.skillsDir, "script", "write.md"), "utf8");
  try {
    const changed = await request("PUT", "/api/skills/script.write", { body: `${before.skill.body}\nThêm một dòng.\n` });
    assert.equal(changed.status, 200);
    assert.notEqual(changed.body.currentHash, before.currentHash);
    assert.equal(changed.body.versions.length, before.versions.length + 1);
    const old = (await request("GET", `/api/prompts/${before.currentHash}`)).body;
    assert.equal(old.body, before.skill.body);
  } finally {
    fs.writeFileSync(path.join(studio.config.skillsDir, "script", "write.md"), original, "utf8");
  }
});

test("requests from another site and unknown hosts are refused", async () => {
  const app = createApp(studio, { webDir: dir, allowedHosts: ["localhost"] });
  const foreign = await app.request("http://localhost/api/channels", { method: "POST", headers: { host: "localhost", origin: "http://evil.example", "content-type": "application/json" }, body: "{}" });
  assert.equal(foreign.status, 403);
  const rebind = await app.request("http://evil.example/api/channels", { headers: { host: "evil.example" } });
  assert.equal(rebind.status, 403);
  const escape = await app.request("http://localhost/files/..%2F..%2Fdb.sqlite", { headers: { host: "localhost" } });
  assert.ok([400, 404].includes(escape.status));
});

test("failed repair preserves valid output and records a failed check in prompt statistics", async () => {
  const project = studio.store.projects()[0]!;
  let count = 0;
  studio.llm.register("flaky", () => ({
    id: "flaky",
    async complete() {
      if (count++) throw new LlmError("disconnected");
      return { text: JSON.stringify({title:"Bản đầu",sections:[{name:"Mở",lines:[{text:SENTENCE}]}]}), model:"local", inputTokens:0,outputTokens:0 };
    },
  }));
  const job = await runJob("script", {projectId:project.id, provider:"flaky"});
  assert.equal(job.status, "done", job.error ?? "");
  const artifact = studio.store.latestArtifact<Script>(project.id,"script")!;
  assert.equal(artifact.data.title, "Bản đầu");
  assert.ok(artifact.findings.some(f=>f.code === "llm.repair"));
  const run = studio.store.run(artifact.runId!);
  const stats = studio.store.promptVersions("script.write").find(v=>v.hash===run.promptHash)!;
  assert.ok(stats.ok < stats.runs);
  assert.equal(studio.store.llmCalls(run.id).length,2);
});

test("queued jobs can be cancelled without starting, running jobs release slots and inbox files", async () => {
  const jobs = Array.from({length: studio.config.maxJobs + 1}, () => studio.jobs.start("extract", {transcript:SENTENCE.repeat(10),provider:"manual"}));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(studio.llm.inbox.pending().length, studio.config.maxJobs);
  const last = jobs.pop()!;
  assert.equal(studio.store.job(last.id).status, "queued");
  studio.jobs.cancel(last.id);
  assert.equal((await studio.jobs.wait(last.id)).status,"cancelled");
  for (const job of jobs) studio.jobs.cancel(job.id);
  await studio.jobs.idle();
  assert.equal(studio.llm.inbox.pending().length,0);
  for (const job of jobs) assert.equal(studio.store.job(job.id).status,"cancelled");
});

test("a channel remembers only explicitly selected feedback, without duplicating it", async () => {
  const channel = studio.store.channels()[0]!;
  for (let i = 0; i < 2; i++) {
    const response = await request("POST", "/api/channels/" + channel.id + "/lessons", { lesson: "Mở bằng câu hỏi." });
    assert.deepEqual(response.body.kit.lessons, ["Mở bằng câu hỏi."]);
  }
});

test("editing a transcript-only blueprint retains the missing-frame warning when unknowns are removed", async () => {
  const record = studio.store.blueprints()[0]!;
  assert.equal(record.hasFrames, false);
  assert.ok(record.data.unknowns.length > 0);
  const saved = await request("PUT", "/api/blueprints/" + record.id, { ...record.data, unknowns: [] });
  assert.ok(saved.body.findings.some((f: { code: string }) => f.code === "blueprint.unknowns"));
});
