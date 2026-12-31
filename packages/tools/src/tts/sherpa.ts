import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { downloadFile, mapLimit, type TtsProvider, type TtsRequest, type TtsResult } from "@studio/core";

interface HubFile {
  type: string;
  path: string;
  size: number;
}

interface SherpaAudio {
  samples: Float32Array;
  sampleRate: number;
}

interface Engine {
  generateAsync(input: { text: string; sid: number; speed: number }): Promise<SherpaAudio>;
}

interface SherpaModule {
  OfflineTts: { createAsync(config: unknown): Promise<Engine> };
}

/** Writes mono 16-bit PCM WAV. */
export function encodeWav(samples: Float32Array, sampleRate: number): Buffer {
  const data = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]!));
    data.writeInt16LE(Math.round(clamped * 32767), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

/** Drops near-silent samples from both ends, keeping `padSec` of room. */
export function trimSilence(samples: Float32Array, sampleRate: number, padSec = 0.04, threshold = 0.004): Float32Array {
  let start = 0;
  let end = samples.length - 1;
  while (start < end && Math.abs(samples[start]!) < threshold) start += 1;
  while (end > start && Math.abs(samples[end]!) < threshold) end -= 1;
  const pad = Math.round(padSec * sampleRate);
  return samples.subarray(Math.max(0, start - pad), Math.min(samples.length, end + 1 + pad));
}

/**
 * Offline voice: sherpa-onnx running a Piper model on the CPU. Free, no network
 * after the first use. The model (about 80 MB) is fetched from Hugging Face
 * into `modelsDir` the first time.
 *
 * Pinned to sherpa-onnx-node 1.x: from 2.0 the package no longer bundles the
 * espeak-ng phonemizer that Piper voices need.
 */
export class SherpaTts implements TtsProvider {
  readonly id = "sherpa";
  private loading: Promise<Engine> | null = null;
  private queue = Promise.resolve();
  private engine: Engine | null = null;

  constructor(private readonly options: { modelsDir: string; repo: string; onStatus?: (message: string) => void }) {}

  private get modelDir(): string {
    return path.join(this.options.modelsDir, this.options.repo.replace(/[^\w.-]+/g, "__"));
  }

  private async ensureModel(signal?: AbortSignal): Promise<string> {
    const dir = this.modelDir;
    const marker = path.join(dir, ".complete");
    if (fs.existsSync(marker)) return dir;
    const { repo, onStatus } = this.options;
    onStatus?.(`Đang tải mô hình giọng đọc ${repo} (chỉ lần đầu)`);
    const response = await fetch(`https://huggingface.co/api/models/${repo}/tree/main?recursive=true`, { signal });
    if (!response.ok) throw new Error(`Không đọc được danh sách file của ${repo}: HTTP ${response.status}`);
    const files = ((await response.json()) as HubFile[]).filter((entry) => entry.type === "file" && !entry.path.startsWith("."));
    await mapLimit(files, 6, async (file) => {
      const target = path.join(dir, file.path);
      if (fs.existsSync(target) && fs.statSync(target).size === file.size) return;
      fs.mkdirSync(path.dirname(target), { recursive: true });
      await downloadFile(`https://huggingface.co/${repo}/resolve/main/${file.path}`, target, { signal, maxBytes: 500 * 1024 * 1024 });
    });
    fs.writeFileSync(marker, new Date().toISOString());
    return dir;
  }

  private async load(signal?: AbortSignal): Promise<Engine> {
    if (this.engine) return this.engine;
    this.loading ??= (async () => {
      const dir = await this.ensureModel(signal);
      let sherpa: SherpaModule;
      try {
        sherpa = createRequire(import.meta.url)("sherpa-onnx-node") as SherpaModule;
      } catch (error) {
        throw new Error(`Chưa cài được sherpa-onnx-node cho máy này (${error instanceof Error ? error.message : error}). Đặt TTS_PROVIDER=edge để dùng giọng trực tuyến.`);
      }
      const model = fs.readdirSync(dir).find((name) => name.endsWith(".onnx"));
      if (!model) throw new Error(`Thư mục ${dir} không có file .onnx.`);
      this.engine = await sherpa.OfflineTts.createAsync({
        model: {
          vits: { model: path.join(dir, model), tokens: path.join(dir, "tokens.txt"), dataDir: path.join(dir, "espeak-ng-data") },
          numThreads: 2,
          provider: "cpu",
        },
        maxNumSentences: 1,
      });
      return this.engine;
    })();
    try {
      return await this.loading;
    } catch (error) {
      this.loading = null;
      throw error;
    }
  }

  async synthesize(request: TtsRequest): Promise<TtsResult> {
    const result = this.queue.then(() => this.generate(request));
    this.queue = result.then(() => {}, () => {});
    return result;
  }

  private async generate(request: TtsRequest): Promise<TtsResult> {
    request.signal?.throwIfAborted();
    const engine = await this.load(request.signal);
    request.signal?.throwIfAborted();
    // Speaker id: models with several voices take a number, anything else means the first.
    const sid = /^\d+$/.test(request.voice) ? Number(request.voice) : 0;
    const audio = await engine.generateAsync({ text: request.text, sid, speed: request.speed || 1 });
    request.signal?.throwIfAborted();
    if (!audio.samples.length) throw new Error("Mô hình không tạo ra âm thanh cho đoạn này.");
    const samples = trimSilence(audio.samples, audio.sampleRate);
    const file = `${request.outBase}.wav`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, encodeWav(samples, audio.sampleRate));
    return { file, seconds: samples.length / audio.sampleRate, voice: `${this.options.repo}#${sid}` };
  }
}
