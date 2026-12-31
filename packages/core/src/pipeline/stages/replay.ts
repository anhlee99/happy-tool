import { z } from "zod";
import { blueprintSchema, checkBlueprint, checkScript, checkStoryboard, resolveStoryboardPlan, scriptSchema, speechUnits, storyboardPlanSchema, type ScriptBrief, type Script, type StoryboardRules } from "../../domain/index.ts";
import { generateIllustration } from "../illustrate.ts";
import { pickSchema, checkPick } from "../pick.ts";
import { runSkill } from "../../llm/runSkill.ts";
import { type Stage, StageError } from "../types.ts";

export type Snapshot =
  | { kind: "image"; references: string[] }
  | { kind: "pick"; count: number }
  | { kind: "extract"; transcript: string; frames: string[] }
  | { kind: "script"; brief: ScriptBrief }
  | { kind: "storyboard"; script: Script; rules: StoryboardRules };

const params = z.object({ runId: z.string().min(1) });

/** Evaluate a prompt on frozen inputs without publishing a new project artifact. */
export const replayStage: Stage<z.infer<typeof params>, { runId: string }> = {
  id: "replay", title: "Thử lại prompt", params,
  async run(studio, { runId }, job) {
    const source = studio.store.run(runId);
    const snapshot = studio.store.snapshot(runId);
    if (!snapshot) throw new StageError("Lần chạy này chưa lưu đủ dữ liệu để thử lại.");
    const common = {
      skillId: source.skillId, variables: source.variables, projectId: source.projectId,
      provider: source.provider, signal: job.signal, snapshot,
      onAttempt: (n: number) => job.progress(n / 4, `Thử prompt · lượt ${n}`),
    };
    if (snapshot.kind === "image") {
      if (!source.projectId) throw new StageError("Không còn dự án gốc.");
      const { runId } = await generateIllustration(studio, {
        projectId: source.projectId, provider: source.provider, variables: source.variables, references: snapshot.references,
      }, job);
      return { runId };
    }
    if (snapshot.kind === "pick") {
      const result = await runSkill(studio, { ...common, schema: pickSchema, check: (v) => checkPick(v.choice, snapshot.count) });
      return { runId: result.run.id };
    }
    if (snapshot.kind === "script") {
      const result = await runSkill(studio, { ...common, schema: scriptSchema, check: (v) => checkScript(v, snapshot.brief) });
      return { runId: result.run.id };
    }
    if (snapshot.kind === "extract") {
      if (!snapshot.frames.every((file) => studio.storage.exists(file))) throw new StageError("Thiếu hình tham chiếu của lần chạy này.");
      const images = snapshot.frames.map((file) => studio.storage.absolute(file));
      const result = await runSkill(studio, { ...common, images, schema: blueprintSchema, check: (v) => checkBlueprint(v, snapshot.transcript, images.length > 0) });
      return { runId: result.run.id };
    }
    const script = scriptSchema.parse(snapshot.script);
    const units = speechUnits(script);
    const result = await runSkill(studio, { ...common, schema: storyboardPlanSchema, check: (plan) => {
      const { storyboard, findings } = resolveStoryboardPlan(plan, units);
      return findings.some((f) => f.level === "error") ? findings : [...findings, ...checkStoryboard(storyboard, script, snapshot.rules)];
    } });
    return { runId: result.run.id };
  },
};
