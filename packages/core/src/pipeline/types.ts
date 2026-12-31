import type { ZodType, ZodTypeDef } from "zod";
import type { Studio } from "../studio.ts";

/** What a running stage can do with its job: report progress and notice cancellation. */
export interface JobHandle {
  readonly id: string;
  readonly signal: AbortSignal;
  /** `fraction` is 0..1 of the whole job. */
  progress(fraction: number, message?: string): void;
}

/**
 * One step of the pipeline. A stage reads what it needs from the studio, does
 * its work through skills (prompts) and tools, and writes its result as an
 * artifact or a library record. Stages never call each other.
 *
 * To add a stage: write a file exporting a Stage, and register it in
 * pipeline/stages/index.ts.
 */
export interface Stage<P = unknown, R = unknown> {
  readonly id: string;
  readonly title: string;
  /** Validates and normalizes the job parameters. */
  readonly params: ZodType<P, ZodTypeDef, unknown>;
  run(studio: Studio, params: P, job: JobHandle): Promise<R>;
}

/** A problem the user can fix (missing input, missing tool). Shown as is. */
export class StageError extends Error {}
