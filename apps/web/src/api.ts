import type {
  Artifact, AssetPlan, BlueprintRecord, Channel, Job, LlmCallRecord, PendingRequest, Project, PromptVersion, RenderOutput, Run, Script, Skill, Storyboard, StyleKit, Timeline,
} from "@studio/core";

export type { Artifact, AssetPlan, BlueprintRecord, Channel, Job, LlmCallRecord, Project, PromptVersion, RenderOutput, Run, Script, Skill, Storyboard, StyleKit, Timeline };

export interface Status {
  imageProvider: string;
  llm: { default: string; providers: string[]; model: string };
  tts: { default: string; providers: string[]; details: Record<string, { unavailable?: string; defaultVoice?: string; voices?: string[] }> };
  footage: Array<{ id: string; kinds: string[]; unavailable: string }>;
  stages: Array<{ id: string; title: string }>;
  workspace: string;
}

export interface VersionRef {
  id: string;
  version: number;
  author: string;
  createdAt: string;
}

export interface ProjectView {
  project: Project;
  channel: Channel;
  latest: {
    script: Artifact<Script> | null;
    storyboard: Artifact<Storyboard> | null;
    assets: Artifact<AssetPlan> | null;
    timeline: Artifact<Timeline> | null;
    render: Artifact<RenderOutput> | null;
  };
  versions: Record<"script" | "storyboard" | "assets" | "timeline" | "render", VersionRef[]>;
  jobs: Job[];
}

export type VersionStats = Omit<PromptVersion, "body"> & { runs: number; ok: number; rating: number | null };
export interface SkillView {
  skill: Skill;
  currentHash: string;
  versions: VersionStats[];
}
export type SkillSummary = Omit<Skill, "body" | "system" | "user">;
export type RunSummary = Omit<Run, "variables">;
export type InboxItem = Omit<PendingRequest, "requestFile" | "responseFile">;

export class ApiError extends Error {}

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api${url}`, {
    method,
    headers: body instanceof FormData || body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // not JSON: reported below
  }
  if (!response.ok) throw new ApiError(data?.error ?? `Lỗi ${response.status}`);
  return data as T;
}

function sendPicture<T>(url: string, file: File) {
  if (file.size > 20 * 1024 * 1024) throw new ApiError("Ảnh vượt quá 20 MB.");
  const data = new FormData();
  data.append("file", file);
  return call<T>("POST", url, data);
}

export const api = {
  reference: (id: string, file: File) => sendPicture<{ path: string }>(`/channels/${id}/references`, file),
  answerImage: (id: string, file: File) => sendPicture<{ ok: boolean }>(`/inbox/${id}/image`, file),
  status: () => call<Status>("GET", "/status"),
  channels: () => call<Channel[]>("GET", "/channels"),
  createChannel: (input: { name: string; platform: string; kit?: unknown }) => call<Channel>("POST", "/channels", input),
  remember: (channelId: string, lesson: string) => call<Channel>("POST", `/channels/${channelId}/lessons`, { lesson }),
  updateChannel: (id: string, input: { name?: string; platform?: string; kit?: unknown }) => call<Channel>("PUT", `/channels/${id}`, input),
  blueprints: () => call<Array<Omit<BlueprintRecord, "transcript">>>("GET", "/blueprints"),
  blueprint: (id: string) => call<BlueprintRecord>("GET", `/blueprints/${id}`),
  saveBlueprint: (id: string, data: unknown) => call<BlueprintRecord>("PUT", `/blueprints/${id}`, data),
  deleteBlueprint: (id: string) => call<void>("DELETE", `/blueprints/${id}`),
  projects: () => call<Project[]>("GET", "/projects"),
  createProject: (input: Partial<Project> & { channelId: string; title: string }) => call<Project>("POST", "/projects", input),
  project: (id: string) => call<ProjectView>("GET", `/projects/${id}`),
  updateProject: (id: string, patch: Partial<Project>) => call<Project>("PUT", `/projects/${id}`, patch),
  artifact: <T>(id: string) => call<Artifact<T>>("GET", `/artifacts/${id}`),
  uploadVisual: (project: string, beat: string, version: string, file: File) => {
    const form = new FormData();
    form.append("file", file);
    form.append("version", version);
    return call("POST", `/projects/${project}/visual/${beat}`, form);
  },
  saveScript: (projectId: string, data: unknown) => call<Artifact<Script>>("POST", `/projects/${projectId}/script`, data),
  saveStoryboard: (projectId: string, data: unknown) => call<Artifact<Storyboard>>("POST", `/projects/${projectId}/storyboard`, data),
  startJob: (stage: string, params: Record<string, unknown>) => call<Job>("POST", "/jobs", { stage, params }),
  jobs: (query = "") => call<Job[]>("GET", `/jobs${query}`),
  cancelJob: (id: string) => call<{ cancelled: boolean }>("POST", `/jobs/${id}/cancel`),
  rerunJob: (id: string) => call<Job>("POST", `/jobs/${id}/rerun`),
  skills: () => call<SkillSummary[]>("GET", "/skills"),
  skill: (id: string) => call<SkillView>("GET", `/skills/${id}`),
  saveSkill: (id: string, body: string) => call<SkillView>("PUT", `/skills/${id}`, { body }),
  prompt: (hash: string) => call<PromptVersion>("GET", `/prompts/${hash}`),
  runs: (query: string) => call<RunSummary[]>("GET", `/runs${query}`),
  run: (id: string) => call<{ run: Run; calls: LlmCallRecord[] }>("GET", `/runs/${id}`),
  rateRun: (id: string, rating: number | null, note: string) => call<Run>("POST", `/runs/${id}/rating`, { rating, note }),
  inbox: () => call<InboxItem[]>("GET", "/inbox"),
  answer: (id: string, text: string) => call<{ ok: boolean }>("POST", `/inbox/${id}`, { text }),
};

/** URL of a file in the workspace, from its stored relative path. */
export function fileUrl(relative: string): string {
  return `/files/${relative.split("/").map(encodeURIComponent).join("/")}`;
}
