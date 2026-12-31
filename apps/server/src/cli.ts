import fs from "node:fs";
import { parseArgs } from "node:util";
import { answerPicture, ASPECTS, defaultStyleKit, type Finding, scriptAsText, type Script, type Storyboard, styleKitSchema } from "@studio/core";
import { createHost } from "./host.ts";

const HELP = `Happy Studio CLI

  channel:create --name <tên> [--aspect 16:9|9:16|1:1] [--platform youtube] [--kit <file.json>]
  channel:list
  extract [--url <link>] [--transcript <file>] [--title <t>] [--notes <text>]
  blueprint:list
  project:create --channel <id> --title <t> --idea <text|@file> [--seconds 60] [--blueprint <id>] [--direction <text>]
  project:list
  run <script|storyboard|assets|compose> --project <id> [--feedback <text>] [--no-render] [--draft] [--refresh] [--review] [--illustrate b01]
  show <script|storyboard|assets|timeline|render> --project <id> [--json]
  inbox                      Liệt kê các yêu cầu LLM đang chờ trả lời
  answer <id> <file>         Trả lời một yêu cầu bằng nội dung file

Thêm --provider <tên> vào extract/run để chọn LLM khác mặc định.`;

function printFindings(findings: Finding[]): void {
  const mark = { error: "✗", warn: "!", info: "·" } as const;
  for (const finding of findings) console.log(`  ${mark[finding.level]} ${finding.message}`);
}

function textArg(value: string | undefined): string {
  if (!value) return "";
  return value.startsWith("@") ? fs.readFileSync(value.slice(1), "utf8") : value;
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      name: { type: "string" }, aspect: { type: "string" }, platform: { type: "string" }, kit: { type: "string" },
      url: { type: "string" }, transcript: { type: "string" }, title: { type: "string" }, notes: { type: "string" },
      channel: { type: "string" }, idea: { type: "string" }, seconds: { type: "string" }, blueprint: { type: "string" }, direction: { type: "string" },
      project: { type: "string" }, feedback: { type: "string" }, provider: { type: "string" },
      "no-render": { type: "boolean" }, draft: { type: "boolean" }, illustrate: { type: "string" }, review: { type: "boolean" }, refresh: { type: "boolean" }, json: { type: "boolean" }, help: { type: "boolean" },
    },
  });
  const [command, ...rest] = positionals;
  if (!command || values.help) {
    console.log(HELP);
    return 0;
  }

  const studio = createHost();
  const { store } = studio;
  const need = (name: keyof typeof values): string => {
    const value = values[name];
    if (typeof value !== "string" || !value) throw new Error(`Thiếu --${name}`);
    return value;
  };

  /** Starts a stage, mirrors its progress to the terminal, and returns the finished job. */
  const runStage = async (stage: string, params: Record<string, unknown>) => {
    const job = studio.jobs.start(stage, params);
    let last = "";
    studio.jobs.on("job", (update) => {
      if (update.id !== job.id) return;
      const line = `${Math.round(update.progress * 100)}% ${update.message}`;
      if (update.message !== last) console.log(`[${stage}] ${line}`);
      last = update.message;
    });
    if (studio.llm.defaultId === "manual" && !values.provider) {
      console.log(`[${stage}] LLM thủ công: trả lời yêu cầu trong ${studio.storage.inboxDir} (hoặc trang Hộp thư LLM).`);
    }
    const done = await studio.jobs.wait(job.id);
    if (done.status !== "done") throw new Error(done.error ?? `Tác vụ kết thúc với trạng thái ${done.status}`);
    return done;
  };

  try {
    switch (command) {
      case "channel:create": {
        const base = values.kit ? JSON.parse(fs.readFileSync(values.kit, "utf8")) : defaultStyleKit();
        const aspect = ASPECTS.find((item) => item === values.aspect) ?? base.aspect;
        const channel = store.createChannel({ name: need("name"), platform: values.platform ?? "youtube", kit: styleKitSchema.parse({ ...base, aspect }) });
        console.log(`${channel.id}  ${channel.name}  (${channel.kit.aspect})`);
        break;
      }
      case "channel:list":
        for (const channel of store.channels()) console.log(`${channel.id}  ${channel.name}  ${channel.platform}  ${channel.kit.aspect}`);
        break;
      case "extract": {
        const done = await runStage("extract", {
          url: values.url ?? "", transcript: values.transcript ? fs.readFileSync(values.transcript, "utf8") : "",
          title: values.title ?? "", notes: textArg(values.notes), provider: values.provider ?? "",
        });
        const blueprint = store.blueprint((done.result as { blueprintId: string }).blueprintId);
        console.log(`${blueprint.id}  ${blueprint.name}`);
        printFindings(blueprint.findings);
        break;
      }
      case "blueprint:list":
        for (const blueprint of store.blueprints()) console.log(`${blueprint.id}  ${blueprint.name}  ${blueprint.sourceUrl}`);
        break;
      case "project:create": {
        const project = store.createProject({
          channelId: need("channel"), title: need("title"), idea: textArg(need("idea")), targetSeconds: Number(values.seconds ?? 60),
          blueprintId: values.blueprint ?? null, direction: textArg(values.direction),
        });
        console.log(`${project.id}  ${project.title}`);
        break;
      }
      case "project:list":
        for (const project of store.projects()) console.log(`${project.id}  ${project.title}  ${project.targetSeconds}s`);
        break;
      case "run": {
        const stage = rest[0];
        if (!stage || !["script", "storyboard", "assets", "compose"].includes(stage)) throw new Error("Cần tên bước: script, storyboard, assets hoặc compose.");
        const params: Record<string, unknown> = { projectId: need("project") };
        if (stage === "script" || stage === "storyboard") Object.assign(params, { feedback: textArg(values.feedback), provider: values.provider ?? "" });
        if (stage === "assets") Object.assign(params, { refreshVisuals: Boolean(values.refresh), reviewVisuals: Boolean(values.review) });
        if (stage === "assets" && values.illustrate) {
          const assets = store.latestArtifact(need("project"), "assets");
          if (!assets) throw new Error("Hãy tạo tài nguyên trước khi tạo ảnh.");
          params.illustration = { beatId: values.illustrate, version: assets.id };
        }
        if (stage === "compose") Object.assign(params, { render: !values["no-render"], draft: Boolean(values.draft) });
        const done = await runStage(stage, params);
        console.log(JSON.stringify(done.result));
        const kind = stage === "compose" ? (values["no-render"] ? "timeline" : "render") : stage;
        const artifact = store.latestArtifact(need("project"), kind as "script");
        if (artifact) printFindings(artifact.findings);
        break;
      }
      case "show": {
        const kind = rest[0] as "script" | "storyboard" | "assets" | "timeline" | "render";
        const artifact = store.latestArtifact(need("project"), kind);
        if (!artifact) throw new Error(`Dự án chưa có ${kind}.`);
        console.log(`# ${kind} v${artifact.version} (${artifact.author})`);
        if (values.json || !["script", "storyboard"].includes(kind)) console.log(JSON.stringify(artifact.data, null, 2));
        else if (kind === "script") console.log(scriptAsText(artifact.data as Script));
        else {
          for (const beat of (artifact.data as Storyboard).beats) {
            console.log(`\n${beat.id} [${beat.sectionId}] ${beat.visual.kind}/${beat.visual.shot}/${beat.visual.camera}  q="${beat.visual.query}"${beat.onScreenText ? `  text="${beat.onScreenText}"` : ""}`);
            console.log(`  LỜI:  ${beat.speaker ? `${beat.speaker}: ` : ""}${beat.text || "(không lời)"}`);
            console.log(`  HÌNH: ${beat.visual.description}`);
          }
        }
        printFindings(artifact.findings);
        break;
      }
      case "inbox":
        for (const request of studio.llm.inbox.pending()) console.log(`${request.id}\n  ${request.requestFile}`);
        break;
      case "answer": {
        const [id, file] = rest;
        if (!id || !file) throw new Error("Cách dùng: answer <id> <file>");
        const item = studio.llm.inbox.pending().find((request) => request.id === id);
        if (item?.output === "image") {
          if (fs.statSync(file).size > 20 * 1024 * 1024) throw new Error("Ảnh vượt quá 20 MB.");
          await answerPicture(studio, id, new File([await fs.promises.readFile(file)], "image"));
        } else if (!studio.llm.inbox.answer(id, fs.readFileSync(file, "utf8"))) {
          throw new Error(`Không có yêu cầu ${id} hoặc câu trả lời trống.`);
        }
        console.log("Đã trả lời.");
        break;
      }
      default:
        console.log(HELP);
        return 1;
    }
    return 0;
  } catch (error) {
    console.error(`Lỗi: ${error instanceof Error ? error.message : error}`);
    return 1;
  } finally {
    await studio.close();
  }
}

process.exitCode = await main();
