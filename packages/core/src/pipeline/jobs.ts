import { EventEmitter } from "node:events";
import { ZodError } from "zod";
import { nowIso } from "../db/database.ts";
import { ConflictError, type Job } from "../db/store.ts";
import type { Studio } from "../studio.ts";
import { StageError } from "./types.ts";

interface Running {
  controller: AbortController;
  done: Promise<void>;
}

/**
 * Runs stages in the background inside this process. Each job is a database
 * row, so progress survives page reloads and a restart leaves a clear trace
 * (see Store.failInterruptedJobs). Emits "job" with the updated Job on every change.
 */
export class Jobs extends EventEmitter {
  private readonly running = new Map<string, Running>();

  private active = 0;
  private readonly queue: Array<() => void> = [];

  private async acquire(signal: AbortSignal): Promise<void> {
    if (this.active < this.studio.config.maxJobs) {
      this.active++;
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const resume = () => {
        signal.removeEventListener("abort", cancel);
        resolve();
      };
      const cancel = () => {
        this.queue.splice(this.queue.indexOf(resume), 1);
        reject(signal.reason);
      };
      this.queue.push(resume);
      signal.addEventListener("abort", cancel, { once: true });
    });
  }

  constructor(private readonly studio: Studio) {
    super();
  }

  /** Validates the parameters and starts the stage. Returns immediately. */
  start(stageId: string, rawParams: unknown): Job {
    const stage = this.studio.stages.get(stageId);
    let params: unknown;
    try {
      params = stage.params.parse(rawParams ?? {});
    } catch (error) {
      if (error instanceof ZodError) {
        throw new StageError(`Tham số không hợp lệ: ${error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ")}`);
      }
      throw error;
    }
    const projectId = typeof (params as { projectId?: unknown }).projectId === "string" ? (params as { projectId: string }).projectId : null;
    const job = this.studio.db.tx(() => {
      if (projectId) {
        const busy = this.studio.store.jobs({ projectId, active: true }).find((job) => job.stage === stageId);
        if (busy) throw new ConflictError(`Bước "${stage.title}" của dự án này đang chạy.`);
      }
      return this.studio.store.createJob({ stage: stageId, projectId, params: params as Record<string, unknown> });
    });
    const controller = new AbortController();
    const update = (patch: Parameters<Studio["store"]["updateJob"]>[1]) => {
      const next = this.studio.store.updateJob(job.id, patch);
      this.emit("job", next);
      return next;
    };

    const done = (async () => {
      // Yield once so the caller receives the queued job before any work starts.
      await Promise.resolve();
      let acquired = false;
      let lastWrite = 0;
      try {
        controller.signal.throwIfAborted();
        await this.acquire(controller.signal);
        acquired = true;
        controller.signal.throwIfAborted();
        update({ status: "running", startedAt: nowIso(), message: "Bắt đầu" });
        const result = await stage.run(this.studio, params, {
          id: job.id,
          signal: controller.signal,
          progress: (fraction, message) => {
            // Throttle: renders report hundreds of times per second.
            const now = Date.now();
            if (message === undefined && now - lastWrite < 300) return;
            lastWrite = now;
            const patch: { progress: number; message?: string } = { progress: Math.max(0, Math.min(1, fraction)) };
            if (message !== undefined) patch.message = message;
            update(patch);
          },
        });
        update({ status: "done", progress: 1, message: "Xong", result: result ?? null, finishedAt: nowIso() });
      } catch (error) {
        if (controller.signal.aborted) {
          update({ status: "cancelled", message: "Đã dừng", finishedAt: nowIso() });
        } else {
          const message = error instanceof Error ? error.message : String(error);
          if (!(error instanceof StageError)) console.error(`[job ${job.id}] ${stageId} failed:`, error);
          update({ status: "failed", error: message, message: "Lỗi", finishedAt: nowIso() });
        }
      } finally {
        if (acquired) {
          const resume = this.queue.shift();
          if (resume) resume();
          else this.active--;
        }
        this.running.delete(job.id);
      }
    })();
    this.running.set(job.id, { controller, done });
    return job;
  }

  cancel(jobId: string): boolean {
    const entry = this.running.get(jobId);
    if (!entry) return false;
    entry.controller.abort(new Error("cancelled"));
    return true;
  }

  /** Resolves with the final state of the job. */
  async wait(jobId: string): Promise<Job> {
    await this.running.get(jobId)?.done;
    return this.studio.store.job(jobId);
  }

  async idle(): Promise<void> {
    while (this.running.size) await Promise.all([...this.running.values()].map((entry) => entry.done));
  }

  async shutdown(): Promise<void> {
    for (const entry of this.running.values()) entry.controller.abort(new Error("shutdown"));
    await this.idle();
  }
}
