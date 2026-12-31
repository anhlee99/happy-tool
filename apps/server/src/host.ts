import { type Config, Studio } from "@studio/core";
import { registerRenderer } from "@studio/renderer";
import { registerTools } from "@studio/tools";

/** Builds the studio with every built-in tool attached. Shared by the HTTP server and the CLI. */
export function createHost(overrides: Partial<Config> = {}): Studio {
  const studio = Studio.create(overrides);
  registerRenderer(studio);
  registerTools(studio);
  return studio;
}
