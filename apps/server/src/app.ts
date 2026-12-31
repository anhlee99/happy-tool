import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { bodyLimit } from "hono/body-limit";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z, ZodError } from "zod";
import {
  answerPicture, normalizePicture, uploadVisual, ARTIFACT_KINDS, type ArtifactKind, ConflictError, defaultStyleKit, type Job, LlmError, NotFoundError, saveEditedBlueprint, saveEditedScript,
  saveEditedStoryboard, SkillError, StageError, type Studio, styleKitSchema, TemplateError,
} from "@studio/core";
import { contentType, parseRange } from "@studio/renderer";

const channelInput = z.object({ name: z.string().trim().min(1).max(80), platform: z.string().trim().max(30).default("youtube"), kit: z.unknown().optional() });
const projectInput = z.object({
  channelId: z.string().min(1),
  title: z.string().trim().min(1).max(160),
  idea: z.string().max(20_000).default(""),
  targetSeconds: z.number().int().min(10).max(3600).default(60),
  direction: z.string().max(5_000).default(""),
  blueprintId: z.string().nullable().default(null),
});
const projectPatch = projectInput.omit({ channelId: true }).partial();

/** Serves one file with Range support, so the browser can seek in video and audio. */
function fileResponse(file: string, rangeHeader: string | undefined): Response {
  const size = fs.statSync(file).size;
  const headers: Record<string, string> = { "Content-Type": contentType(file), "Accept-Ranges": "bytes", "Cache-Control": "no-cache" };
  const range = parseRange(rangeHeader, size);
  const stream = (options?: { start: number; end: number }) => Readable.toWeb(fs.createReadStream(file, options)) as unknown as ReadableStream;
  if (range) {
    return new Response(stream(range), { status: 206, headers: { ...headers, "Content-Range": `bytes ${range.start}-${range.end}/${size}`, "Content-Length": String(range.end - range.start + 1) } });
  }
  return new Response(stream(), { status: 200, headers: { ...headers, "Content-Length": String(size) } });
}

/**
 * The HTTP API. A thin layer: every route validates its input, calls the
 * studio, and returns JSON. No business rules live here.
 */
export function createApp(studio: Studio, options: { webDir: string; allowedHosts: string[] }): Hono {
  const app = new Hono();
  const { store } = studio;

  // The server is for one person on their own machine. These two checks stop a
  // web page elsewhere from reaching it through the browser (DNS rebinding, CSRF).
  app.use("*", async (c, next) => {
    const host = (c.req.header("host") ?? "").split(":")[0] ?? "";
    if (!options.allowedHosts.includes(host)) return c.json({ error: "Host không hợp lệ." }, 403);
    if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
      const origin = c.req.header("origin");
      if (origin && new URL(origin).host !== c.req.header("host")) return c.json({ error: "Origin không hợp lệ." }, 403);
    }
    await next();
  });

  app.onError((error, c) => {
    if (error instanceof NotFoundError) return c.json({ error: error.message }, 404);
    if (error instanceof ConflictError) return c.json({ error: error.message }, 409);
    if (error instanceof ZodError) {
      return c.json({ error: `Dữ liệu không hợp lệ: ${error.issues.slice(0, 6).map((issue) => `${issue.path.join(".") || "(gốc)"}: ${issue.message}`).join("; ")}` }, 422);
    }
    if (error instanceof StageError || error instanceof SkillError || error instanceof TemplateError || error instanceof LlmError || error instanceof SyntaxError) {
      return c.json({ error: error.message }, 422);
    }
    console.error(error);
    return c.json({ error: "Lỗi máy chủ. Xem nhật ký của tiến trình server." }, 500);
  });

  const api = new Hono();

  api.post("/tts/preview", bodyLimit({ maxSize: 8192 }), async (c) => {
    const input = z.object({
      provider: z.string().min(1), voice: z.string().trim().max(150).default(""),
      text: z.string().trim().min(1).max(300), speed: z.number().min(0.5).max(2).default(1),
    }).parse(await c.req.json());
    if (!studio.tools.tts.has(input.provider)) throw new StageError("Công cụ giọng đọc không tồn tại.");
    const provider = studio.tools.tts.get(input.provider);
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "studio-voice-"));
    try {
      const result = await provider.synthesize({ ...input, outBase: path.join(dir, "preview"), signal: c.req.raw.signal });
      return new Response(new Uint8Array(await fs.promises.readFile(result.file)), {
        headers: { "Content-Type": contentType(result.file), "Cache-Control": "no-store" },
      });
    } catch (error) {
      throw new StageError(error instanceof Error ? error.message : "Không tạo được giọng thử.");
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  });

  api.get("/status", (c) => c.json({
    llm: { default: studio.llm.defaultId, providers: studio.llm.ids(), model: studio.config.llm.model },
    imageProvider: studio.config.imageProvider,
    tts: {
      default: studio.config.tts.provider, providers: studio.tools.tts.all().map((item) => item.id),
      details: Object.fromEntries(studio.tools.tts.all().map((item) => [item.id, {
        unavailable: item.unavailableReason?.(), defaultVoice: item.defaultVoice, voices: item.voices,
      }])),
    },
    footage: studio.config.footage.providers.filter((id) => studio.tools.footage.has(id)).map((id) => {
      const provider = studio.tools.footage.get(id);
      return { id, kinds: provider.kinds, unavailable: provider.unavailableReason() };
    }),
    stages: studio.stages.all().map((stage) => ({ id: stage.id, title: stage.title })),
    workspace: studio.storage.root,
  }));

  // ----- Channels -----
  const pictureLimit = bodyLimit({
    maxSize: 21 * 1024 * 1024, onError: (c) => c.json({ error: "Ảnh vượt quá 20 MB." }, 413),
  });
  api.post("/channels/:id/references", pictureLimit, async (c) => {
    const channel = store.channel(c.req.param("id"));
    const file = (await c.req.formData()).get("file");
    if (!(file instanceof File)) throw new StageError("Thiếu ảnh.");
    const image = await normalizePicture(studio, file, studio.storage.channelAssetsDir(channel));
    return c.json({ path: studio.storage.relative(image) }, 201);
  });
  api.get("/channels", (c) => c.json(store.channels()));
  api.post("/channels", async (c) => {
    const input = channelInput.parse(await c.req.json());
    return c.json(store.createChannel({ name: input.name, platform: input.platform, kit: input.kit ? styleKitSchema.parse(input.kit) : defaultStyleKit() }), 201);
  });
  api.get("/channels/:id", (c) => c.json(store.channel(c.req.param("id"))));
  api.post("/channels/:id/lessons", async (c) => {
    const { lesson } = z.object({ lesson: z.string().trim().min(1).max(4000) }).parse(await c.req.json());
    const { id, kit } = store.channel(c.req.param("id"));
    kit.lessons = [...new Set([...kit.lessons, ...lesson.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)])];
    return c.json(store.updateChannel(id, { kit }));
  });
  api.put("/channels/:id", async (c) => {
    const input = channelInput.partial().parse(await c.req.json());
    return c.json(store.updateChannel(c.req.param("id"), { name: input.name, platform: input.platform, kit: input.kit ? styleKitSchema.parse(input.kit) : undefined }));
  });

  // ----- Blueprints -----
  api.get("/blueprints", (c) => c.json(store.blueprints().map(({ transcript: _transcript, ...rest }) => rest)));
  api.get("/blueprints/:id", (c) => c.json(store.blueprint(c.req.param("id"))));
  api.put("/blueprints/:id", async (c) => c.json(saveEditedBlueprint(studio, c.req.param("id"), await c.req.json())));
  api.delete("/blueprints/:id", (c) => {
    store.deleteBlueprint(c.req.param("id"));
    return c.body(null, 204);
  });

  // ----- Projects and their artifacts -----
  const projectView = (id: string) => {
    const project = store.project(id);
    const all = store.artifactVersions(id);
    const latest: Partial<Record<ArtifactKind, unknown>> = {};
    const versions: Partial<Record<ArtifactKind, Array<{ id: string; version: number; author: string; createdAt: string }>>> = {};
    for (const kind of ARTIFACT_KINDS) {
      const ofKind = all.filter((artifact) => artifact.kind === kind);
      latest[kind] = ofKind[0] ? store.artifact(ofKind[0].id) : null;
      versions[kind] = ofKind.map(({ id: artifactId, version, author, createdAt }) => ({ id: artifactId, version, author, createdAt }));
    }
    return { project, channel: store.channel(project.channelId), latest, versions, jobs: store.jobs({ projectId: id, limit: 20 }) };
  };

  api.get("/projects", (c) => c.json(store.projects(c.req.query("channelId") || undefined)));
  api.post("/projects", async (c) => c.json(store.createProject(projectInput.parse(await c.req.json())), 201));
  api.get("/projects/:id", (c) => c.json(projectView(c.req.param("id"))));
  api.put("/projects/:id", async (c) => c.json(store.updateProject(c.req.param("id"), projectPatch.parse(await c.req.json()))));
  api.get("/artifacts/:id", (c) => c.json(store.artifact(c.req.param("id"))));
  api.post("/projects/:id/visual/:beat", bodyLimit({
    maxSize: 101 * 1024 * 1024, onError: (c) => c.json({ error: "Tệp vượt quá 100 MB." }, 413),
  }), async (c) => {
    const form = await c.req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new StageError("Thiếu tệp.");
    return c.json(await uploadVisual(studio, c.req.param("id"), c.req.param("beat"), String(form.get("version")), file), 201);
  });
  api.post("/projects/:id/script", async (c) => c.json(saveEditedScript(studio, c.req.param("id"), await c.req.json()), 201));
  api.post("/projects/:id/storyboard", async (c) => c.json(saveEditedStoryboard(studio, c.req.param("id"), await c.req.json()), 201));

  // ----- Jobs -----
  api.post("/jobs", async (c) => {
    const input = z.object({ stage: z.string().min(1), params: z.record(z.unknown()).default({}) }).parse(await c.req.json());
    if (!studio.stages.has(input.stage)) throw new StageError(`Không có bước "${input.stage}".`);
    return c.json(studio.jobs.start(input.stage, input.params), 202);
  });
  api.get("/jobs", (c) => c.json(store.jobs({ projectId: c.req.query("projectId") || undefined, active: c.req.query("active") === "1" })));
  api.get("/jobs/:id", (c) => c.json(store.job(c.req.param("id"))));
  api.post("/jobs/:id/cancel", (c) => c.json({ cancelled: studio.jobs.cancel(c.req.param("id")) }));
  /** Runs a past job again with the same parameters and whatever the prompts say now. */
  api.post("/jobs/:id/rerun", (c) => {
    const job = store.job(c.req.param("id"));
    return c.json(studio.jobs.start(job.stage, job.params), 202);
  });

  /** Live job updates. The page also re-reads state on reconnect, so a missed event is harmless. */
  api.get("/events", (c) => streamSSE(c, async (stream) => {
    const queue: Job[] = [];
    let wake: (() => void) | null = null;
    const onJob = (job: Job) => {
      queue.push(job);
      wake?.();
    };
    studio.jobs.on("job", onJob);
    stream.onAbort(() => {
      studio.jobs.off("job", onJob);
      wake?.();
    });
    try {
      while (!stream.aborted) {
        while (queue.length) await stream.writeSSE({ event: "job", data: JSON.stringify(queue.shift()) });
        // Wake on the next job, or after 20 s to send a keep-alive.
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 20_000);
          wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
        wake = null;
        if (!queue.length && !stream.aborted) await stream.writeSSE({ event: "ping", data: "" });
      }
    } finally {
      studio.jobs.off("job", onJob);
    }
  }));

  // ----- Skills (prompts), their versions and runs -----
  api.get("/skills", (c) => c.json(studio.skills.list().map(({ body: _body, system: _system, user: _user, ...rest }) => rest)));
  api.get("/skills/:id", (c) => {
    const skill = studio.skills.get(c.req.param("id"));
    // Make sure the text on disk is in the history, even if it has not been run yet.
    const currentHash = store.savePromptVersion(skill.id, skill.body);
    return c.json({ skill, currentHash, versions: store.promptVersions(skill.id) });
  });
  api.put("/skills/:id", async (c) => {
    const input = z.object({ body: z.string().min(1).max(200_000) }).parse(await c.req.json());
    const skill = studio.skills.save(c.req.param("id"), input.body);
    return c.json({ skill, currentHash: store.savePromptVersion(skill.id, skill.body), versions: store.promptVersions(skill.id) });
  });
  api.get("/prompts/:hash", (c) => c.json(store.promptVersion(c.req.param("hash"))));
  api.get("/runs", (c) => c.json(store.runs({ skillId: c.req.query("skillId") || undefined, projectId: c.req.query("projectId") || undefined, limit: 60 }).map(({ variables: _variables, ...rest }) => rest)));
  api.get("/runs/:id", (c) => c.json({ run: store.run(c.req.param("id")), calls: store.llmCalls(c.req.param("id")) }));
  api.post("/runs/:id/rating", async (c) => {
    const input = z.object({ rating: z.number().int().min(1).max(5).nullable(), note: z.string().max(4_000).default("") }).parse(await c.req.json());
    return c.json(store.rateRun(c.req.param("id"), input.rating, input.note));
  });

  // ----- Manual LLM inbox -----
  api.get("/inbox", (c) => c.json(studio.llm.inbox.pending().map(({ requestFile: _a, responseFile: _b, images, ...rest }) => ({ ...rest, images: images.map((image) => studio.storage.relative(image)) }))));
  api.post("/inbox/:id/image", pictureLimit, async (c) => {
    const id = c.req.param("id");
    const file = (await c.req.formData()).get("file");
    if (!(file instanceof File)) throw new StageError("Thiếu ảnh.");
    await answerPicture(studio, id, file);
    return c.json({ ok: true });
  });
  api.post("/inbox/:id", async (c) => {
    const input = z.object({ text: z.string().trim().min(1).max(500_000) }).parse(await c.req.json());
    if (!studio.llm.inbox.answer(c.req.param("id"), input.text)) throw new NotFoundError("Yêu cầu này không còn chờ trả lời.");
    return c.json({ ok: true });
  });

  api.all("*", (c) => c.json({ error: "Không có đường dẫn này." }, 404));
  app.route("/api", api);

  // ----- Workspace media -----
  app.get("/files/*", (c) => {
    const relative = decodeURIComponent(c.req.path.slice("/files/".length));
    let file: string;
    try {
      file = studio.storage.absolute(relative);
    } catch {
      return c.json({ error: "Đường dẫn không hợp lệ." }, 400);
    }
    // The inbox holds prompts, not media.
    if (relative.startsWith(".") || !fs.existsSync(file) || !fs.statSync(file).isFile()) return c.json({ error: "Không có file này." }, 404);
    return fileResponse(file, c.req.header("range"));
  });

  // ----- Web app -----
  app.get("*", (c) => {
    const index = path.join(options.webDir, "index.html");
    if (!fs.existsSync(index)) {
      return c.text("Chưa build giao diện web. Chạy `npm run build`, hoặc chạy `npm run web` để dùng bản phát triển ở cổng 5173.", 503);
    }
    const requested = path.resolve(options.webDir, `.${c.req.path}`);
    const inside = !path.relative(options.webDir, requested).startsWith("..");
    const file = inside && fs.existsSync(requested) && fs.statSync(requested).isFile() ? requested : index;
    const type = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff", ".json": "application/json" }[path.extname(file)] ?? contentType(file);
    return new Response(Readable.toWeb(fs.createReadStream(file)) as unknown as ReadableStream, {
      headers: { "Content-Type": type, "Cache-Control": file === index ? "no-cache" : "public, max-age=31536000, immutable" },
    });
  });

  return app;
}
