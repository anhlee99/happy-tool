import { z } from "zod";
import type { Beat, Finding } from "../domain/index.ts";
import { runSkill } from "../llm/runSkill.ts";
import type { Studio } from "../studio.ts";
import type { FootageCandidate } from "../tools/types.ts";
import type { ProjectContext } from "./context.ts";

export const pickSchema = z.object({ choice: z.number().int().nonnegative(), reason: z.string().trim().min(1) });
export function checkPick(choice: number, count: number): Finding[] {
  return choice <= count ? [] : [{ level: "error", code: "pick.range", message: `Chỉ chọn 0 hoặc số từ 1 đến ${count}.` }];
}

export async function chooseVisual(studio: Studio, context: ProjectContext, beat: Beat, candidates: FootageCandidate[], signal: AbortSignal) {
  const result = await runSkill(studio, {
    skillId: "assets.pick", projectId: context.project.id, signal, schema: pickSchema,
    snapshot: { kind: "pick", count: candidates.length },
    variables: {
      aspect: context.kit.aspect, style: context.kit.visualRules, speech: beat.text,
      description: beat.visual.description, query: beat.visual.query,
      candidates: JSON.stringify(candidates.map((c, i) => ({
        number: i + 1, title: c.title.slice(0, 200), description: c.keywords.slice(0, 400),
        kind: c.kind, width: c.width, height: c.height, seconds: c.seconds, page: c.pageUrl,
      }))),
    },
    check: ({choice}) => checkPick(choice, candidates.length),
  });
  return { candidate: candidates[result.value.choice - 1], reason: result.value.reason };
}
