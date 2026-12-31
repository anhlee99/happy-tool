import { z } from "zod";
import { checkScript, type Script, type ScriptBrief, scriptSchema, WORD_TOLERANCE, wordBudget } from "../../domain/index.ts";
import { runSkill } from "../../llm/runSkill.ts";
import { blueprintForScript, charactersBlock, languageName, loadProject, type ProjectContext, scriptAsText } from "../context.ts";
import { type Stage, StageError } from "../types.ts";

const params = z.object({
  projectId: z.string().min(1),
  /** What to change in the current script. Empty writes a fresh one. */
  feedback: z.string().trim().default(""),
  provider: z.string().default(""),
});

export function scriptBrief(context: ProjectContext): ScriptBrief {
  return {
    targetSeconds: context.project.targetSeconds,
    wordsPerMinute: context.wordsPerMinute,
    speakers: context.kit.characters.map((character) => character.name),
    referencePhrases: context.blueprint?.data.voice.signaturePhrases ?? [],
  };
}

export function scriptFindings(script: Script, context: ProjectContext) {
  return checkScript(script, scriptBrief(context));
}

/** Script: idea + blueprint + channel rules -> spoken lines grouped in sections. */
export const scriptStage: Stage<z.infer<typeof params>, { artifactId: string; version: number }> = {
  id: "script",
  title: "Viết kịch bản",
  params,
  async run(studio, input, job) {
    const context = loadProject(studio, input.projectId);
    const { project, kit, blueprint } = context;
    if (!project.idea.trim()) throw new StageError("Dự án chưa có ý tưởng. Hãy nhập ý tưởng trước khi viết kịch bản.");

    const current = studio.store.latestArtifact<Script>(project.id, "script");
    if (input.feedback && !current) throw new StageError("Chưa có kịch bản nào để sửa theo góp ý.");
    const revising = Boolean(input.feedback && current);
    const words = wordBudget(project.targetSeconds, context.wordsPerMinute);

    job.progress(0.1, revising ? "Đang sửa kịch bản" : "Đang viết kịch bản");
    const result = await runSkill(studio, {
      snapshot: { kind: "script", brief: scriptBrief(context) },
      skillId: "script.write",
      projectId: project.id,
      provider: input.provider,
      signal: job.signal,
      schema: scriptSchema,
      check: (value) => scriptFindings(value, context),
      onAttempt: (attempt) => job.progress(0.1 + attempt * 0.25, attempt > 1 ? `Đang sửa lỗi (lần ${attempt})` : undefined),
      variables: {
        language: languageName(context.language),
        idea: project.idea,
        direction: project.direction,
        targetSeconds: String(project.targetSeconds),
        wordsMin: String(Math.round(words * (1 - WORD_TOLERANCE))),
        wordsMax: String(Math.round(words * (1 + WORD_TOLERANCE))),
        channel: context.channel.name,
        writingRules: [kit.writingRules, ...kit.lessons.map((lesson) => "- " + lesson)].filter(Boolean).join("\n"),
        characters: charactersBlock(kit),
        intro: kit.intro,
        outro: kit.outro,
        blueprint: blueprint ? blueprintForScript(blueprint.data) : "",
        currentScript: revising ? scriptAsText(current!.data) : "",
        feedback: revising ? input.feedback : "",
      },
    });

    const artifact = studio.store.addArtifact({
      projectId: project.id,
      kind: "script",
      data: result.value,
      findings: result.findings,
      author: "stage",
      runId: result.run.id,
    });
    return { artifactId: artifact.id, version: artifact.version };
  },
};
