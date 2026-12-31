import type { ReactNode } from "react";
import type { Finding } from "@studio/core/domain";
import { api, type Job, type Status, type VersionRef } from "../api.ts";

export function Findings({ items }: { items: Finding[] }) {
  if (!items.length) return null;
  const order = { error: 0, warn: 1, info: 2 } as const;
  return (
    <ul className="findings">
      {[...items].sort((a, b) => order[a.level] - order[b.level]).map((finding, index) => (
        <li key={index} className={finding.level}>{finding.message}</li>
      ))}
    </ul>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

export function ErrorBox({ message }: { message: string }) {
  return message ? <div className="errorbox">{message}</div> : null;
}

const STAGE_NAMES: Record<string, string> = { extract: "Trích xuất", script: "Viết kịch bản", storyboard: "Phân cảnh", assets: "Giọng đọc và footage", compose: "Dựng phim" };

/** The running job of a stage: progress, a cancel button, and a pointer to the inbox when a person must answer. */
export function JobStatus({ job, manual }: { job: Job | undefined; manual: boolean }) {
  if (!job) return null;
  if (job.status === "failed") return <ErrorBox message={`${STAGE_NAMES[job.stage] ?? job.stage} lỗi: ${job.error ?? ""}`} />;
  if (job.status !== "running" && job.status !== "queued") return null;
  const waitsForPerson = Boolean(job.params.illustration) || (manual && (["extract", "script", "storyboard"].includes(job.stage) || Boolean(job.params.reviewVisuals)));
  return (
    <div className="notice">
      <div className="row">
        <span>{STAGE_NAMES[job.stage] ?? job.stage}: {job.message || "đang chờ"}</span>
        <div className="progress"><div style={{ width: `${Math.round(job.progress * 100)}%` }} /></div>
        <span className="muted">{Math.round(job.progress * 100)}%</span>
        <button onClick={() => void api.cancelJob(job.id)}>Dừng</button>
      </div>
      {waitsForPerson && (
        <p className="small">Xem yêu cầu trong <a href="#/inbox">Hộp thư LLM</a> và gửi kết quả tại đó.</p>
      )}
    </div>
  );
}

export function ProviderSelect({ status, value, onChange }: { status: Status | null; value: string; onChange: (value: string) => void }) {
  if (!status) return null;
  return (
    <select value={value} onChange={(event) => onChange(event.target.value)} style={{ width: 190 }} title="LLM dùng cho lần chạy này">
      <option value="">LLM mặc định ({status.llm.default})</option>
      {status.llm.providers.filter((id) => id !== status.llm.default).map((id) => <option key={id} value={id}>{id}</option>)}
    </select>
  );
}

export function VersionSelect({ versions, value, onChange }: { versions: VersionRef[]; value: string; onChange: (id: string) => void }) {
  if (versions.length < 2) return null;
  return (
    <select value={value} onChange={(event) => onChange(event.target.value)} style={{ width: 230 }}>
      {versions.map((item, index) => (
        <option key={item.id} value={item.id}>
          v{item.version} · {item.author === "user" ? "sửa tay" : "máy tạo"} · {new Date(item.createdAt).toLocaleString("vi-VN")}{index === 0 ? " (mới nhất)" : ""}
        </option>
      ))}
    </select>
  );
}

export function seconds(value: number): string {
  const total = Math.round(value);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}
