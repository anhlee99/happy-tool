import { useState } from "react";
import { api } from "../api.ts";
import { ErrorBox, Field } from "../components/common.tsx";
import { useAction, useLoad } from "../lib/hooks.ts";

export function ProjectsPage() {
  const projects = useLoad(api.projects, []);
  const channels = useLoad(api.channels, []);
  const blueprints = useLoad(api.blueprints, []);
  const action = useAction();
  const [form, setForm] = useState({ channelId: "", title: "", idea: "", targetSeconds: 60, blueprintId: "" });
  const channelId = form.channelId || channels.data?.[0]?.id || "";

  const create = () => action.run(async () => {
    const project = await api.createProject({ ...form, channelId, blueprintId: form.blueprintId || null });
    window.location.hash = `#/projects/${project.id}`;
  });

  return (
    <>
      <h1>Dự án</h1>
      <ErrorBox message={projects.error || channels.error || action.error} />
      {channels.data && !channels.data.length ? (
        <div className="notice">Chưa có kênh nào. Mỗi dự án thuộc một kênh, và kênh giữ phong cách chung cho mọi video. <a href="#/channels">Tạo kênh đầu tiên</a>.</div>
      ) : (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Video mới</h2>
          <div className="grid2">
            <Field label="Tiêu đề làm việc">
              <input type="text" value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} />
            </Field>
            <div className="grid3">
              <Field label="Kênh">
                <select value={channelId} onChange={(event) => setForm({ ...form, channelId: event.target.value })}>
                  {channels.data?.map((channel) => <option key={channel.id} value={channel.id}>{channel.name} ({channel.kit.aspect})</option>)}
                </select>
              </Field>
              <Field label="Thời lượng (giây)">
                <input type="number" min={10} max={3600} value={form.targetSeconds} onChange={(event) => setForm({ ...form, targetSeconds: Number(event.target.value) })} />
              </Field>
              <Field label="Blueprint">
                <select value={form.blueprintId} onChange={(event) => setForm({ ...form, blueprintId: event.target.value })}>
                  <option value="">Không dùng</option>
                  {blueprints.data?.map((blueprint) => <option key={blueprint.id} value={blueprint.id}>{blueprint.name}</option>)}
                </select>
              </Field>
            </div>
          </div>
          <Field label="Ý tưởng: video nói về gì, cho ai, các ý chính và tư liệu bạn có">
            <textarea rows={4} value={form.idea} onChange={(event) => setForm({ ...form, idea: event.target.value })} />
          </Field>
          <button className="primary" disabled={action.busy || !form.title.trim() || !channelId} onClick={create}>Tạo dự án</button>
        </div>
      )}
      <div className="list">
        {projects.data?.map((project) => (
          <a key={project.id} className="item" href={`#/projects/${project.id}`}>
            <strong>{project.title}</strong>
            <span className="muted"> · {channels.data?.find((channel) => channel.id === project.channelId)?.name} · {project.targetSeconds} giây · cập nhật {new Date(project.updatedAt).toLocaleString("vi-VN")}</span>
          </a>
        ))}
        {projects.data && !projects.data.length && <p className="muted">Chưa có dự án nào.</p>}
      </div>
    </>
  );
}
