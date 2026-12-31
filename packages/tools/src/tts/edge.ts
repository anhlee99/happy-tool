import fs from "node:fs";
import path from "node:path";
import type { TtsProvider, TtsRequest, TtsResult } from "@studio/core";

/**
 * Online voice through Microsoft Edge's read-aloud service. Free, no key, many
 * natural voices (vi-VN-HoaiMyNeural, vi-VN-NamMinhNeural, ...). Needs an
 * outbound WebSocket to speech.platform.bing.com, which some company networks block.
 */
export class EdgeTts implements TtsProvider {
  readonly id = "edge";

  constructor(private readonly options: { defaultVoice: string; measure: (file: string) => Promise<number> }) {}

  get defaultVoice() { return this.options.defaultVoice; }

  async synthesize(request: TtsRequest): Promise<TtsResult> {
    const { MsEdgeTTS, OUTPUT_FORMAT } = await import("msedge-tts");
    const voice = request.voice || this.options.defaultVoice;
    const tts = new MsEdgeTTS();
    const timeout = AbortSignal.timeout(30_000);
    const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;
    signal.throwIfAborted();
    const close = () => tts.close();
    signal.addEventListener("abort", close, { once: true });
    const chunks: Buffer[] = [];
    try {
      await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
      signal.throwIfAborted();
      const percent = Math.round(((request.speed || 1) - 1) * 100);
      const text = request.text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
      const { audioStream } = tts.toStream(text, { rate: `${percent >= 0 ? "+" : ""}${percent}%` });
      for await (const chunk of audioStream) chunks.push(Buffer.from(chunk));
      signal.throwIfAborted();
    } catch (error) {
      signal.throwIfAborted();
      throw new Error(`Edge không hoàn thành giọng đọc. Thử lại hoặc chọn sherpa. ${error instanceof Error ? error.message : error}`);
    } finally {
      signal.removeEventListener("abort", close);
      tts.close();
    }
    const audio = Buffer.concat(chunks);
    if (audio.length < 1000) throw new Error("Dịch vụ giọng đọc Edge không trả về âm thanh. Mạng có thể đang chặn WebSocket; thử TTS_PROVIDER=sherpa.");

    const file = `${request.outBase}.mp3`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, audio);
    return { file, seconds: await this.options.measure(file), voice };
  }
}
