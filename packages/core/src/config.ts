import fs from "node:fs";
import path from "node:path";
import tls from "node:tls";
import { fileURLToPath } from "node:url";

/** Repository root: the folder that holds `skills/`, `data/` and `workspace/`. */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

export interface LlmConfig {
  provider: string;
  model: string;
  apiKey: string;
  baseUrl: string;
  jsonMode: boolean;
  temperature: number | null;
  timeoutSec: number;
  retries: number;
  /** Per-stage model overrides, keyed by stage id. */
  stageModels: Record<string, string>;
}

export interface Config {
  root: string;
  dataDir: string;
  workspaceDir: string;
  skillsDir: string;
  dbPath: string;
  host: string;
  port: number;
  maxJobs: number;
  imageProvider: string;
  trustSystemCa: boolean;
  llm: LlmConfig;
  tts: { provider: string; sherpaModel: string; edgeVoice: string; vbeeAppId: string; vbeeToken: string; vbeeVoice: string; vieneuVoice: string };
  footage: { providers: string[]; pexelsKey: string; pixabayKey: string };
  render: { browserExecutable: string; concurrency: number | null };
}

/** Parses KEY=VALUE lines. Quotes around the value are removed, `#` starts a comment line. */
export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    let value = line.slice(eq + 1).trim();
    if (value.length >= 2 && /^(".*"|'.*')$/.test(value)) value = value.slice(1, -1);
    out[line.slice(0, eq).trim()] = value;
  }
  return out;
}

function bool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === "") return fallback;
  return /^(1|true|yes|on)$/i.test(value);
}

function num(name: string, value: string | undefined, fallback: number | null): number | null {
  if (value === undefined || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`${name} must be a number, got "${value}"`);
  return parsed;
}

function list(value: string | undefined, fallback: string[]): string[] {
  if (!value) return fallback;
  return value.split(",").map((item) => item.trim().toLowerCase()).filter(Boolean);
}

/**
 * Builds the configuration from `.env` in the root plus the process environment
 * (the process environment wins). `overrides` is for tests.
 */
export function loadConfig(overrides: Partial<Config> = {}, env: NodeJS.ProcessEnv = process.env): Config {
  const root = overrides.root ?? REPO_ROOT;
  const envFile = path.join(root, ".env");
  const fileEnv = fs.existsSync(envFile) ? parseEnvFile(fs.readFileSync(envFile, "utf8")) : {};
  const get = (key: string): string | undefined => env[key] ?? fileEnv[key];
  const resolve = (value: string) => path.resolve(root, value);

  const stageModels: Record<string, string> = {};
  for (const [key, value] of Object.entries({ ...fileEnv, ...env })) {
    const match = /^LLM_MODEL_([A-Z_]+)$/.exec(key);
    if (match?.[1] && value) stageModels[match[1].toLowerCase()] = value;
  }

  const dataDir = resolve(get("DATA_DIR") || "data");
  const config: Config = {
    root,
    dataDir,
    workspaceDir: resolve(get("WORKSPACE_DIR") || "workspace"),
    skillsDir: path.join(root, "skills"),
    dbPath: path.join(dataDir, "studio.sqlite"),
    host: get("HOST") || "127.0.0.1",
    imageProvider: get("IMAGE_PROVIDER") || "manual",
    maxJobs: Math.max(1, Math.floor(num("MAX_JOBS", get("MAX_JOBS"), 3) ?? 3)),
    port: num("PORT", get("PORT"), 8787) ?? 8787,
    trustSystemCa: bool(get("TRUST_SYSTEM_CA"), true),
    llm: {
      provider: (get("LLM_PROVIDER") || "manual").toLowerCase(),
      model: get("LLM_MODEL") || "",
      apiKey: get("LLM_API_KEY") || "",
      baseUrl: get("LLM_BASE_URL") || "",
      jsonMode: bool(get("LLM_JSON_MODE"), true),
      temperature: num("LLM_TEMPERATURE", get("LLM_TEMPERATURE"), null),
      timeoutSec: num("LLM_TIMEOUT_SEC", get("LLM_TIMEOUT_SEC"), 180) ?? 180,
      retries: num("LLM_RETRIES", get("LLM_RETRIES"), 2) ?? 2,
      stageModels,
    },
    tts: {
      provider: (get("TTS_PROVIDER") || "sherpa").toLowerCase(),
      sherpaModel: get("TTS_SHERPA_MODEL") || "csukuangfj/vits-piper-vi_VN-vais1000-medium",
      vbeeAppId: get("VBEE_APP_ID")?.trim() || "",
      vbeeToken: get("VBEE_ACCESS_TOKEN")?.trim() || "",
      vbeeVoice: get("VBEE_VOICE") || "hn_female_ngochuyen_full_48k-fhg",
      vieneuVoice: get("VIENEU_VOICE") || "Phạm Tuyên",
      edgeVoice: get("TTS_EDGE_VOICE") || "vi-VN-HoaiMyNeural",
    },
    footage: {
      providers: list(get("FOOTAGE_PROVIDERS"), ["pexels", "pixabay", "wikimedia", "openverse"]),
      pexelsKey: get("PEXELS_API_KEY") || "",
      pixabayKey: get("PIXABAY_API_KEY") || "",
    },
    render: {
      browserExecutable: get("BROWSER_EXECUTABLE") || "",
      concurrency: num("RENDER_CONCURRENCY", get("RENDER_CONCURRENCY"), null),
    },
  };
  return { ...config, ...overrides };
}

let systemCaApplied = false;

/**
 * Adds the operating system's certificate store to Node's trusted roots, so HTTPS
 * works behind a corporate proxy that re-signs traffic. Safe to call repeatedly.
 */
export function trustSystemCa(): boolean {
  if (systemCaApplied) return true;
  const api = tls as typeof tls & {
    getCACertificates?: (type: string) => string[];
    setDefaultCACertificates?: (certs: string[]) => void;
  };
  if (!api.getCACertificates || !api.setDefaultCACertificates) return false;
  api.setDefaultCACertificates([...api.getCACertificates("default"), ...api.getCACertificates("system")]);
  systemCaApplied = true;
  return true;
}
