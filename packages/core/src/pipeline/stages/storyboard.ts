import { z } from "zod";
import {
  checkStoryboard, estimateSpeechSeconds, type Finding, resolveStoryboardPlan, type Script, speechUnits, type Storyboard, storyboardPlanSchema, type StoryboardRules,
} from "../../domain/index.ts";
import { runSkill } from "../../llm/runSkill.ts";
import type { Studio } from "../../studio.ts";
import type { FootageProvider } from "../../tools/types.ts";
import { blueprintForStoryboard, charactersBlock, languageName, loadProject, type ProjectContext } from "../context.ts";
import { type Stage, StageError } from "../types.ts";

const params = z.object({
  projectId: z.string().min(1),
  /** What to change compared with the current storyboard. */
  feedback: z.string().trim().default(""),
  provider: z.string().default(""),
});

export function storyboardRules(context: ProjectContext, script: Script): StoryboardRules {
  const fromBlueprint = context.blueprint?.data.pacing.beatSeconds ?? 0;
  const base = context.kit.aspect === "9:16" ? 5 : 7;
  // A reference that cuts faster or slower than our default sets the ceiling, within reason.
  const wanted = fromBlueprint > 0 ? Math.min(base + 1, Math.max(3, Math.round(fromBlueprint * 1.2))) : base;
  // A beat cannot be shorter than its longest indivisible unit, so never demand that.
  const longestUnit = Math.max(0, ...speechUnits(script).map((unit) => estimateSpeechSeconds(unit.text, context.wordsPerMinute)));
  return { wordsPerMinute: context.wordsPerMinute, maxBeatSeconds: Math.max(wanted, Math.ceil(longestUnit)) };
}

/** Footage sources that are configured and usable right now, in search order. */
export function availableFootage(studio: Studio): FootageProvider[] {
  return studio.config.footage.providers
    .filter((id) => studio.tools.footage.has(id))
    .map((id) => studio.tools.footage.get(id))
    .filter((provider) => !provider.unavailableReason());
}

export function storyboardFindings(board: Storyboard, script: Script, context: ProjectContext): Finding[] {
  return checkStoryboard(board, script, storyboardRules(context, script));
}

/**
 * Storyboard: script -> beats, each pairing spoken words with one picture. The
 * model assigns numbered speech units to beats instead of retyping the words,
 * so the script reaches the voice-over unchanged.
 */
export const storyboardStage: Stage<z.infer<typeof params>, { artifactId: string; version: number }> = {
  id: "storyboard",
  title: "Phân cảnh",
  params,
  async run(studio, input, job) {
    const context = loadProject(studio, input.projectId);
    const { project, kit, blueprint } = context;
    const script = studio.store.latestArtifact<Script>(project.id, "script");
    if (!script) throw new StageError("Chưa có kịch bản. Hãy viết kịch bản trước khi phân cảnh.");

    const units = speechUnits(script.data);
    const rules = storyboardRules(context, script.data);
    const sectionOf = new Map(script.data.sections.map((section) => [section.id, section]));
    const unitLines: string[] = [];
    let lastSection = "";
    for (const unit of units) {
      if (unit.sectionId !== lastSection) {
        const section = sectionOf.get(unit.sectionId)!;
        unitLines.push(`\n— ${section.id} · ${section.name}${section.purpose ? `: ${section.purpose}` : ""}${section.visualIdea ? ` (ý hình: ${section.visualIdea})` : ""}`);
        lastSection = unit.sectionId;
      }
      const seconds = estimateSpeechSeconds(unit.text, context.wordsPerMinute).toFixed(1);
      unitLines.push(`${unit.n}. (${seconds}s) ${unit.speaker ? `[${unit.speaker}] ` : ""}${unit.text}`);
    }

    const resolve = (plan: z.infer<typeof storyboardPlanSchema>) => {
      const { storyboard, findings } = resolveStoryboardPlan(plan, units);
      // Content checks only make sense once the plan covers the script.
      const structural = findings.some((finding) => finding.level === "error");
      return { storyboard, findings: structural ? findings : [...findings, ...checkStoryboard(storyboard, script.data, rules)] };
    };

    job.progress(0.1, "Đang phân cảnh");
    const result = await runSkill(studio, {
      snapshot: { kind: "storyboard", script: script.data, rules },
      skillId: "storyboard.plan",
      projectId: project.id,
      provider: input.provider,
      signal: job.signal,
      schema: storyboardPlanSchema,
      check: (plan) => resolve(plan).findings,
      onAttempt: (attempt) => job.progress(0.1 + attempt * 0.25, attempt > 1 ? `Đang sửa lỗi (lần ${attempt})` : undefined),
      variables: {
        language: languageName(context.language),
        title: script.data.title,
        units: unitLines.join("\n").trim(),
        unitCount: String(units.length),
        maxBeatSeconds: String(rules.maxBeatSeconds),
        aspect: kit.aspect,
        visualRules: kit.visualRules,
        characters: charactersBlock(kit),
        blueprint: blueprint ? blueprintForStoryboard(blueprint.data) : "",
        sources: availableFootage(studio).map((provider) => `- ${provider.description}`).join("\n"),
        feedback: input.feedback,
      },
    });

    const { storyboard } = resolve(result.value);
    if (!storyboard.beats.length) throw new StageError("Không có beat hợp lệ. Xem lỗi trong trang Prompt.");
    const artifact = studio.store.addArtifact({
      projectId: project.id,
      kind: "storyboard",
      data: storyboard,
      findings: result.findings,
      author: "stage",
      runId: result.run.id,
      basedOn: { script: script.id },
    });
    return { artifactId: artifact.id, version: artifact.version };
  },
};
