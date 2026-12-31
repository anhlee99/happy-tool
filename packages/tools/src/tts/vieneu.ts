import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import type { MediaTools, TtsProvider, TtsRequest, TtsResult } from "@studio/core";

/** Serialize inference to keep one ONNX model warm across the beats of a project. */
export class VieneuTts implements TtsProvider {
  readonly id = "vieneu";
  private child?: ChildProcessWithoutNullStreams;
  private idle?: NodeJS.Timeout;
  private queue = Promise.resolve();
  private readonly shutdown = new AbortController();
  constructor(private readonly dir: string, private readonly script: string, readonly defaultVoice: string,
    private readonly media: () => MediaTools) {}

  private get python() {
    return path.join(this.dir, process.platform === "win32" ? "venv/Scripts/python.exe" : "venv/bin/python");
  }
  get voices(): string[] {
    try { return JSON.parse(fs.readFileSync(path.join(this.dir, "voices.json"), "utf8")); }
    catch { return []; }
  }
  unavailableReason() {
    return fs.existsSync(this.python) && this.voices.length ? "" : "Chạy npm run setup:vieneu ở thư mục dự án để cài giọng local.";
  }
  validate(_text: string, speed: number, voice = "") {
    if (!(speed >= 0.5 && speed <= 2)) return "Tốc độ VieNeu phải từ 0,5 đến 2.";
    return this.voices.includes(voice.trim() || this.defaultVoice) ? "" : "Tên giọng VieNeu không hợp lệ. Kiểm tra cả giọng riêng của nhân vật.";
  }

  private start() {
    const worker = spawn(this.python, [this.script], {
      cwd: this.dir, env: { ...process.env, HF_HOME: path.join(this.dir, "hf"), HF_HUB_OFFLINE: "1", HF_HUB_DISABLE_TELEMETRY: "1" },
    });
    worker.stderr.resume();
    worker.stdin.on("error", () => worker.kill());
    worker.once("close", () => { if (this.child === worker) this.child = undefined; });
    return worker;
  }

  private stop() {
    clearTimeout(this.idle);
    this.child?.kill();
    this.child = undefined;
  }
  close() {
    this.shutdown.abort();
    this.stop();
  }

  synthesize(request: TtsRequest) {
    const task = this.queue.then(() => this.generate(request));
    this.queue = task.then(() => {}, () => {});
    return task;
  }

  private async generate({ text, voice, outBase, speed, signal }: TtsRequest): Promise<TtsResult> {
    const abort = AbortSignal.any([this.shutdown.signal, AbortSignal.timeout(180000), ...(signal ? [signal] : [])]);
    abort.throwIfAborted();
    const issue = this.unavailableReason() || this.validate(text, speed, voice);
    if (issue) throw new Error(issue);
    voice = voice.trim() || this.defaultVoice;
    const file = outBase + ".wav";
    const raw = speed === 1 ? file : outBase + ".raw.wav";
    fs.mkdirSync(path.dirname(file), { recursive: true });
    clearTimeout(this.idle);
    const worker = this.child ??= this.start();
    const lines = createInterface({ input: worker.stdout });
    const cancel = () => worker.kill();
    abort.addEventListener("abort", cancel, { once: true });
    try {
      const response = new Promise<string>((resolve, reject) => {
        const failed = () => reject(new Error("VieNeu đã dừng. Kiểm tra lại bằng npm run setup:vieneu."));
        worker.once("error", failed);
        lines.once("close", failed);
        lines.once("line", (line) => {
          worker.off("error", failed);
          lines.off("close", failed);
          resolve(line);
        });
      });
      worker.stdin.write(JSON.stringify({ text, voice, file: raw }) + "\n");
      const result = JSON.parse(await response);
      if (!result.ok) throw new Error("VieNeu: " + result.error);
      const media = this.media();
      if (raw !== file) await media.changeTempo(raw, file, speed);
      const { seconds } = await media.probe(file);
      abort.throwIfAborted();
      if (!(seconds > 0)) throw new Error("Tệp VieNeu không có âm thanh.");
      return { file, seconds, voice };
    } catch (error) {
      this.stop();
      abort.throwIfAborted();
      throw error;
    } finally {
      lines.close();
      abort.removeEventListener("abort", cancel);
      if (this.child) this.idle = setTimeout(() => this.stop(), 60000);
      if (raw !== file) fs.rmSync(raw, { force: true });
    }
  }
}
