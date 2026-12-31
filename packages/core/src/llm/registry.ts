import type { LlmConfig } from "../config.ts";
import { ManualInbox, ManualProvider } from "./manual.ts";
import { OpenAiCompatProvider, PRESETS } from "./openaiCompat.ts";
import { LlmError, type LlmProvider } from "./types.ts";

type Factory = () => LlmProvider;

/** Holds the available model backends. Add one with `register`. */
export class LlmRegistry {
  private readonly factories = new Map<string, Factory>();
  private readonly instances = new Map<string, LlmProvider>();

  constructor(private readonly config: LlmConfig, readonly inbox: ManualInbox) {
    this.register("manual", () => new ManualProvider(inbox));
    for (const id of Object.keys(PRESETS)) this.register(id, () => new OpenAiCompatProvider(id, config));
  }

  register(id: string, factory: Factory): void {
    this.factories.set(id, factory);
    this.instances.delete(id);
  }

  get defaultId(): string {
    return this.config.provider;
  }

  ids(): string[] {
    return [...this.factories.keys()];
  }

  /** Returns the provider, creating it on first use. Empty id means the configured default. */
  get(id = ""): LlmProvider {
    const name = id || this.config.provider;
    const existing = this.instances.get(name);
    if (existing) return existing;
    const factory = this.factories.get(name);
    if (!factory) throw new LlmError(`Không có LLM provider "${name}". Các lựa chọn: ${this.ids().join(", ")}.`);
    const provider = factory();
    this.instances.set(name, provider);
    return provider;
  }

  /** The model to use for a stage: its override if set, else the provider default. */
  modelFor(stage: string): string {
    return this.config.stageModels[stage] ?? "";
  }

  get retries(): number {
    return this.config.retries;
  }
}
