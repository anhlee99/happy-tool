import type { Registry } from "../../tools/types.ts";
import type { Stage } from "../types.ts";
import { replayStage } from "./replay.ts";
import { assetsStage } from "./assets.ts";
import { composeStage } from "./compose.ts";
import { extractStage } from "./extract.ts";
import { scriptStage } from "./script.ts";
import { storyboardStage } from "./storyboard.ts";

/** The pipeline, in order. Register a new stage here. */
export function registerStages(stages: Registry<Stage<any, any>>): void {
  stages.register(extractStage).register(scriptStage).register(storyboardStage).register(assetsStage).register(composeStage).register(replayStage);
}
