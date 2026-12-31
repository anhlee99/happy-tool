import { useEffect, useState } from "react";
import type { Finding } from "@studio/core/domain";
import { api, type Job, type ProjectView, type Status } from "../api.ts";
import { ErrorBox, Field, JobStatus } from "../components/common.tsx";
import { useAction, useJobEvents, useLoad } from "../lib/hooks.ts";
import { AssetsTab } from "./project/AssetsTab.tsx";
import { RenderTab } from "./project/RenderTab.tsx";
import { ScriptTab } from "./project/ScriptTab.tsx";
import { StoryboardTab } from "./project/StoryboardTab.tsx";

/** What every tab receives: the project's current state and ways to act on it. */
export interface TabProps {
  view: ProjectView;
  status: Status | null;
  /** True while a job of this tab's stage is running. */
  busy: boolean;
  start: (stage: string, params?: Record<string, unknown>) => Promise<boolean>;
  reload: () => Promise<void>;
}

const TABS = [
  { id: "brief", label: "Ý tưởng", stage: "" },
  { id: "script", label: "Kịch bản", stage: "script" },
  { id: "storyboard", label: "Phân cảnh", stage: "storyboard" },
  { id: "assets", label: "Tài nguyên", stage: "assets" },
  { id: "render", label: "Dựng phim", stage: "compose" },
] as const;
type TabId = (typeof TABS)[number]["id"];

function dotClass(findings: Finding[] | undefined, exists: boolean): string {
  if (!exists) return "dot";
  if (findings?.some((finding) => finding.level === "error")) return "dot error";
  if (findings?.some((finding) => finding.level === "warn")) return "dot warn";
  return "dot done";
}

function BriefTab({ view, reload }: TabProps) {
  const { project } = view;
  const blueprints = useLoad(api.blueprints, []);
  const [form, setForm] = useState({ title: project.title, idea: project.idea, direction: project.direction, targetSeconds: project.targetSeconds, blueprintId: project.blueprintId ?? "" });
  const [saved, setSaved] = useState(false);
  const action = useAction();
  const change = (patch: Partial<typeof form>) => {
    setSaved(false);
    setForm({ ...form, ...patch });
  };
  const save = () => action.run(async () => {
    await api.updateProject(project.id, { ...form, blueprintId: form.blueprintId || null });
    setSaved(true);
    await reload();
  });
  return (
    <div className="card">
      <div className="grid2">
        <Field label="Tiêu đề làm việc"><input type="text" value={form.title} onChange={(event) => change({ title: event.target.value })} /></Field>
        <div className="grid2">
          <Field label="Thời lượng (giây)"><input type="number" min={10} max={3600} value={form.targetSeconds} onChange={(event) => change({ targetSeconds: Number(event.target.value) })} /></Field>
          <Field label="Blueprint">
            <select value={form.blueprintId} onChange={(event) => change({ blueprintId: event.target.value })}>
              <option value="">Không dùng</option>
              {blueprints.data?.map((blueprint) => <option key={blueprint.id} value={blueprint.id}>{blueprint.name}</option>)}
            </select>
          </Field>
        </div>
      </div>
      <Field label="Ý tưởng: video nói về gì, cho ai, các ý chính, số liệu và tư liệu bạn có. Model chỉ dùng chi tiết cụ thể có ở đây.">
        <textarea rows={8} value={form.idea} onChange={(event) => change({ idea: event.target.value })} />
      </Field>
      <Field label="Yêu cầu riêng cho video này (tùy chọn): góc nhìn, điều phải có, điều phải tránh">
        <textarea rows={3} value={form.direction} onChange={(event) => change({ direction: event.target.value })} />
      </Field>
      <ErrorBox message={action.error} />
      <div className="row">
        <button className="primary" disabled={action.busy} onClick={save}>Lưu</button>
        {saved && <span className="muted">Đã lưu. Sang tab Kịch bản để viết.</span>}
      </div>
    </div>
  );
}

export function ProjectPage({ id, tab: tabInUrl, status }: { id: string; tab?: string; status: Status | null }) {
  const view = useLoad(() => api.project(id), [id]);
  // The tab is part of the address, so a tab can be linked to and survives a reload.
  const tab: TabId = TABS.find((item) => item.id === tabInUrl)?.id ?? "brief";
  const setTab = (next: TabId) => {
    window.location.hash = `#/projects/${id}/${next}`;
  };
  const [jobs, setJobs] = useState<Record<string, Job>>({});
  const action = useAction();

  // Open on the furthest stage that has output.
  const [placed, setPlaced] = useState(false);
  useEffect(() => {
    if (!view.data || placed) return;
    const { latest } = view.data;
    if (!tabInUrl) setTab(latest.render || latest.timeline ? "render" : latest.assets ? "assets" : latest.storyboard ? "storyboard" : latest.script ? "script" : "brief");
    setJobs(Object.fromEntries(view.data.jobs.filter((job) => job.status === "running" || job.status === "queued").map((job) => [job.stage, job])));
    setPlaced(true);
  }, [view.data, placed]);

  useJobEvents((job) => job.projectId === id, (job) => {
    setJobs((current) => ({ ...current, [job.stage]: job }));
    if (job.status !== "running" && job.status !== "queued") void view.reload();
  });

  if (!view.data) return <ErrorBox message={view.error} />;
  const { project, channel, latest } = view.data;
  const active = (stage: string) => jobs[stage]?.status === "running" || jobs[stage]?.status === "queued";
  const start = (stage: string, params: Record<string, unknown> = {}) => action.run(async () => {
    const job = await api.startJob(stage, { projectId: id, ...params });
    setJobs((current) => current[stage]?.id === job.id ? current : { ...current, [stage]: job });
  });
  const current = TABS.find((item) => item.id === tab)!;
  const props: TabProps = { view: view.data, status, busy: active(current.stage), start, reload: view.reload };
  const exists: Record<TabId, boolean> = { brief: Boolean(project.idea), script: Boolean(latest.script), storyboard: Boolean(latest.storyboard), assets: Boolean(latest.assets), render: Boolean(latest.render) };
  const findings: Record<TabId, Finding[] | undefined> = { brief: undefined, script: latest.script?.findings, storyboard: latest.storyboard?.findings, assets: latest.assets?.findings, render: latest.render?.findings };

  return (
    <>
      <p className="small"><a href="#/projects">← Dự án</a></p>
      <h1>{project.title}</h1>
      <p className="muted small">
        Kênh <a href={`#/channels/${channel.id}`}>{channel.name}</a> · {channel.kit.aspect} · mục tiêu {project.targetSeconds} giây · thư mục workspace/{channel.slug}/{project.slug}/
      </p>
      <div className="tabs">
        {TABS.map((item) => (
          <button key={item.id} className={tab === item.id ? "active" : ""} onClick={() => setTab(item.id)}>
            {item.label}
            <span className={active(item.stage) ? "dot warn" : dotClass(findings[item.id], exists[item.id])} />
          </button>
        ))}
      </div>
      <ErrorBox message={action.error} />
      {current.stage && <JobStatus job={jobs[current.stage]} manual={status?.llm.default === "manual"} />}
      {tab === "brief" && <BriefTab {...props} />}
      {tab === "script" && <ScriptTab {...props} />}
      {tab === "storyboard" && <StoryboardTab {...props} />}
      {tab === "assets" && <AssetsTab {...props} />}
      {tab === "render" && <RenderTab key={latest.storyboard?.id + ":" + latest.timeline?.id} {...props} />}
    </>
  );
}
