import fs from "node:fs/promises";
import path from "node:path";
import type { TtsProvider, TtsRequest, TtsResult } from "@studio/core";

export class VbeeTts implements TtsProvider {
  readonly id = "vbee";
  constructor(private readonly options: {
    appId: string; token: string; defaultVoice: string;
    measure: (file: string) => Promise<number>;
    send?: typeof fetch;
  }) {}

  get defaultVoice() { return this.options.defaultVoice; }

  unavailableReason() {
    return this.options.appId && this.options.token ? "" : "Điền VBEE_APP_ID và VBEE_ACCESS_TOKEN vào .env rồi khởi động lại máy chủ.";
  }

  validate(text: string, speed: number) {
    if (Array.from(text).length > 300) return "VBee Realtime hỗ trợ tối đa 300 ký tự. Hãy chia nhỏ lời đọc của cảnh.";
    if (!(speed >= 0.25 && speed <= 1.9)) return "Tốc độ VBee tối đa là 1,9.";
    return "";
  }

  async synthesize({ text, voice, speed, outBase, signal }: TtsRequest): Promise<TtsResult> {
    const issue = this.unavailableReason() || this.validate(text, speed);
    if (issue) throw new Error(issue);
    const voiceCode = voice.trim() || this.defaultVoice;
    const timeout = AbortSignal.timeout(60000);
    const response = await (this.options.send ?? fetch)("https://api.vbee.vn/v1/tts", {
      method: "POST", redirect: "error", signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: { "Authorization": "Bearer " + this.options.token, "App-Id": this.options.appId, "Content-Type": "application/json" },
      body: JSON.stringify({ text, mode: "sync", voiceCode, outputFormat: "mp3", bitrate: 128, speed }),
    });
    if (!response.ok || response.headers.get("content-type")?.includes("json")) {
      await response.body?.cancel();
      const hint = [401, 403].includes(response.status) ? "Kiểm tra App ID và token."
        : response.status === 429 ? "Đã chạm giới hạn yêu cầu." : "Kiểm tra mã giọng và hạn mức tài khoản.";
      throw new Error(`VBee không trả về âm thanh (HTTP ${response.status}). ${hint}`);
    }
    const data = new Uint8Array(await response.arrayBuffer());
    if (!data.length) throw new Error("VBee trả về tệp rỗng.");
    const file = outBase + ".mp3";
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, data);
    try {
      const seconds = await this.options.measure(file);
      if (!(seconds > 0)) throw new Error("Âm thanh VBee không hợp lệ.");
      return { voice: voiceCode, file, seconds };
    } catch (error) {
      await fs.rm(file, { force: true });
      throw error;
    }
  }
}
