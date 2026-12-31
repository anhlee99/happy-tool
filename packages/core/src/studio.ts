import { type Config, loadConfig, trustSystemCa } from "./config.ts";
import { Database } from "./db/database.ts";
import { Store } from "./db/store.ts";
import { ManualInbox } from "./llm/manual.ts";
import { LlmRegistry } from "./llm/registry.ts";
import { Jobs } from "./pipeline/jobs.ts";
import { registerStages } from "./pipeline/stages/index.ts";
import type { Stage } from "./pipeline/types.ts";
import { Skills } from "./skills/skills.ts";
import { Storage } from "./storage.ts";
import { Registry, Tools } from "./tools/types.ts";

/**
 * The application as one object. Nothing in the codebase keeps module-level
 * state: everything hangs off a Studio, so tests build an isolated one and a
 * host (server, CLI) builds one and registers its tools on it.
 */
export class Studio {
  readonly db: Database;
  readonly store: Store;
  readonly skills: Skills;
  readonly storage: Storage;
  readonly llm: LlmRegistry;
  readonly tools = new Tools();
  readonly stages = new Registry<Stage<any, any>>("bước");
  readonly jobs: Jobs;

  constructor(readonly config: Config) {
    if (config.trustSystemCa) trustSystemCa();
    this.db = new Database(config.dbPath);
    this.store = new Store(this.db);
    this.skills = new Skills(config.skillsDir);
    this.storage = new Storage(config.workspaceDir);
    this.llm = new LlmRegistry(config.llm, new ManualInbox(this.storage.inboxDir));
    this.jobs = new Jobs(this);
    registerStages(this.stages);
    // A job row with our own pid at startup is a leftover from an earlier process that had the same pid.
    this.store.failAbandonedJobs("Chương trình đã dừng khi tác vụ đang chạy. Hãy chạy lại.");
  }

  static create(overrides: Partial<Config> = {}): Studio {
    return new Studio(loadConfig(overrides));
  }

  async close(): Promise<void> {
    await this.jobs.shutdown();
    for (const provider of this.tools.tts.all()) provider.close?.();
    this.db.close();
  }
}
