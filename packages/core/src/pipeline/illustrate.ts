import fs from "node:fs";
import path from "node:path";
import type { Beat, VisualPick } from "../domain/index.ts";
import { normalizePicture, uploadVisual } from "../services/upload.ts";
import { renderSkill } from "../skills/skills.ts";
import type { Studio } from "../studio.ts";
import { loadProject, type ProjectContext } from "./context.ts";
import { type JobHandle, StageError } from "./types.ts";

export interface IllustrationInput {
  projectId: string;
  provider: string;
  variables: Record<string, string>;
  references: string[];
}

export async function illustrate(studio: Studio, context: ProjectContext, beat: Beat, version: string, job: JobHandle) {
  const { kit, project } = context;
  const input = {
    projectId: project.id, provider: studio.config.imageProvider, references: kit.referenceImages,
    variables: {
      aspect: kit.aspect, beat: beat.id, title: project.title, description: beat.visual.description || beat.text,
      prompt: beat.visual.prompt, style: kit.visualRules, palette: Object.values(kit.palette).join(", "),
      characters: kit.characters.filter((c) => c.look).map((c) => c.name + " — " + c.look).join("\n"),
      shot: beat.visual.shot,
    },
  };
  const result = await generateIllustration(studio, input, job, { beatId: beat.id, version });
  return result.artifact!;
}

/** Prompt trials write a separate picture, leaving the current edit intact. */
export async function generateIllustration(studio: Studio, input: IllustrationInput, job: JobHandle, target?: { beatId: string; version: string }) {
  const { store, storage } = studio;
  const { variables, provider, projectId } = input;
  const { channel, project } = loadProject(studio, projectId);
  const generator = studio.tools.images.get(provider);
  const skill = studio.skills.get("assets.illustrate");
  const rendered = renderSkill(skill, variables);
  const prompt = [rendered.system, rendered.user].join("\n\n");
  const dir = storage.channelAssetsDir(channel);
  const references = input.references.map((file) => {
    const absolute = storage.absolute(file);
    if (path.dirname(absolute) !== dir || !file.endsWith(".jpg") || !storage.exists(file)) {
      throw new StageError("Ảnh tham chiếu không thuộc kênh hoặc đã bị xóa.");
    }
    return absolute;
  });
  const promptHash = store.savePromptVersion(skill.id, skill.body);
  const run = store.createRun({ skillId: skill.id, projectId, variables, provider, promptHash, snapshot: { kind: "image", references: input.references } });
  const start = Date.now();
  const finish = (output: string | null, error: string | null) => store.finishRun(run.id, {
    status: error === null ? "ok" : "failed", attempts: 1, model: generator.id, inputTokens: 0, outputTokens: 0,
    findings: [], latencyMs: Date.now() - start, output, error,
  });
  try {
    job.progress(0.15, generator.id === "manual" ? "Đang chờ ảnh trong Hộp thư LLM" : "Đang tạo ảnh");
    const file = await generator.generate({ prompt, aspect: variables.aspect!, references, signal: job.signal });
    job.signal.throwIfAborted();
    job.progress(0.85, "Chuẩn hóa ảnh");
    const generation: NonNullable<VisualPick["generation"]> = { provider, promptHash, prompt, references: input.references };
    if (target) {
      const artifact = await uploadVisual(studio, projectId, target.beatId, target.version, file, {
        jobId: job.id, signal: job.signal, generation, runId: run.id,
      });
      finish(artifact.data.beats.find((b) => b.beatId === target.beatId)!.visual!.path, null);
      return { runId: run.id, artifact };
    }
    const trial = await normalizePicture(studio, file, storage.projectDir(channel, project, "footage"));
    if (job.signal.aborted) {
      fs.rmSync(trial, { force: true });
      job.signal.throwIfAborted();
    }
    finish(storage.relative(trial), null);
    return { runId: run.id, artifact: null };
  } catch (error) {
    finish(null, job.signal.aborted ? "Đã dừng." : error instanceof Error ? error.message : String(error));
    throw error;
  }
}
