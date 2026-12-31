import path from "node:path";
import type { Studio } from "@studio/core";
import { OpenverseFootage } from "./footage/openverse.ts";
import { PexelsFootage } from "./footage/pexels.ts";
import { PixabayFootage } from "./footage/pixabay.ts";
import { WikimediaFootage } from "./footage/wikimedia.ts";
import { YoutubeReference } from "./reference/youtube.ts";
import { ManualImages } from "./images/manual.ts";
import { VbeeTts } from "./tts/vbee.ts";
import { VieneuTts } from "./tts/vieneu.ts";
import { EdgeTts } from "./tts/edge.ts";
import { SherpaTts } from "./tts/sherpa.ts";

export { OpenverseFootage, PexelsFootage, PixabayFootage, WikimediaFootage, YoutubeReference, EdgeTts, SherpaTts, VbeeTts, VieneuTts };

/**
 * Registers the built-in tools on a studio. To add a tool, implement the
 * matching interface from @studio/core (TtsProvider, FootageProvider,
 * ReferenceSource) in this package and register it here.
 */
export function registerTools(studio: Studio): void {
  const { config, tools } = studio;

  tools.images.register(new ManualImages(studio.llm.inbox));
  tools.references.register(new YoutubeReference());

  tools.tts.register(new SherpaTts({ modelsDir: path.join(config.dataDir, "models"), repo: config.tts.sherpaModel }));
  const media = () => {
    if (!tools.media) throw new Error("Giọng đọc cần ffmpeg và ffprobe.");
    return tools.media;
  };
  const measure = async (file: string) => (await media().probe(file)).seconds;
  tools.tts.register(new EdgeTts({ defaultVoice: config.tts.edgeVoice, measure }));
  tools.tts.register(new VbeeTts({
    appId: config.tts.vbeeAppId, token: config.tts.vbeeToken, defaultVoice: config.tts.vbeeVoice, measure,
  }));
  tools.tts.register(new VieneuTts(path.join(config.dataDir, "vieneu"),
    path.join(config.root, "scripts/vieneu_worker.py"), config.tts.vieneuVoice, media));

  tools.footage
    .register(new PexelsFootage(config.footage.pexelsKey))
    .register(new PixabayFootage(config.footage.pixabayKey))
    .register(new WikimediaFootage())
    .register(new OpenverseFootage());
}
