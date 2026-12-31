import path from "node:path";
import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { createHost } from "./host.ts";

const studio = createHost();
const { host, port, root } = studio.config;
const app = createApp(studio, {
  webDir: path.join(root, "apps", "web", "dist"),
  allowedHosts: [...new Set(["localhost", "127.0.0.1", host])],
});

const server = serve({ fetch: app.fetch, hostname: host, port }, () => {
  console.log(`Happy Studio: http://${host === "0.0.0.0" ? "localhost" : host}:${port}`);
  console.log(`LLM: ${studio.llm.defaultId}${studio.config.llm.model ? ` (${studio.config.llm.model})` : ""} · Giọng đọc: ${studio.config.tts.provider} · Workspace: ${studio.storage.root}`);
});

let closing = false;
async function shutdown(): Promise<void> {
  if (closing) return;
  closing = true;
  server.close();
  await studio.close();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
