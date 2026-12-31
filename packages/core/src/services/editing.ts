import type { Artifact, BlueprintRecord } from "../db/store.ts";
import { blueprintSchema, checkBlueprint, type Script, scriptSchema, type Storyboard, storyboardSchema } from "../domain/index.ts";
import { loadProject } from "../pipeline/context.ts";
import { scriptFindings } from "../pipeline/stages/script.ts";
import { storyboardFindings } from "../pipeline/stages/storyboard.ts";
import { StageError } from "../pipeline/types.ts";
import type { Studio } from "../studio.ts";

/**
 * Hand edits. An edit goes through the same schema and the same checks as a
 * model's output and is saved as a new version, so a later stage cannot tell
 * (and need not care) who wrote the artifact.
 */

export function saveEditedScript(studio: Studio, projectId: string, data: unknown): Artifact<Script> {
  const context = loadProject(studio, projectId);
  const script = scriptSchema.parse(data);
  return studio.store.addArtifact({ projectId, kind: "script", data: script, findings: scriptFindings(script, context), author: "user" });
}

export function saveEditedStoryboard(studio: Studio, projectId: string, data: unknown): Artifact<Storyboard> {
  const context = loadProject(studio, projectId);
  const script = studio.store.latestArtifact<Script>(projectId, "script");
  if (!script) throw new StageError("Dự án chưa có kịch bản.");
  const board = storyboardSchema.parse(data);
  return studio.store.addArtifact({
    projectId, kind: "storyboard", data: board, findings: storyboardFindings(board, script.data, context), author: "user", basedOn: { script: script.id },
  });
}

export function saveEditedBlueprint(studio: Studio, id: string, data: unknown): BlueprintRecord {
  const current = studio.store.blueprint(id);
  const blueprint = blueprintSchema.parse(data);
  return studio.store.updateBlueprint(id, blueprint, checkBlueprint(blueprint, current.transcript, current.hasFrames));
}
