import { useEffect, useState } from "react";
import { api, fileUrl, type LlmCallRecord, type Run, type RunSummary } from "../api.ts";
import { ErrorBox, Findings } from "../components/common.tsx";
import { useAction, useJobEvents, useLoad } from "../lib/hooks.ts";

function runLabel(run: RunSummary) {
  if (run.status !== "ok") return run.status === "failed" ? "lỗi" : "đang chạy";
  return run.findings.some((f) => f.level === "error") ? "cần sửa" : "đạt";
}

function RunOutput({ run }: { run: Run }) {
  if (!run.output) return <ErrorBox message={run.error || "Chưa có kết quả."} />;
  if (run.skillId === "assets.illustrate") return (
    <a href={fileUrl(run.output)} download><img style={{ width: "100%" }} src={fileUrl(run.output)} alt="Ảnh kết quả" /></a>
  );
  let text = run.output;
  try { text = JSON.stringify(JSON.parse(text), null, 2); } catch { /* Keep prose surrounding JSON. */ }
  return <pre>{text}</pre>;
}

function Comparison({ first, second }: { first: string; second: string }) {
  const pair = useLoad(() => Promise.all([api.run(first), api.run(second)]), [first, second]);
  if (!pair.data) return <ErrorBox message={pair.error} />;
  return <div className="card">
    <h3>So sánh trên cùng đầu vào</h3>
    <div className="grid2">
      {pair.data.map(({ run }) => <div key={run.id} style={{ minWidth: 0 }}>
        <strong>{run.promptHash.slice(0, 7)} · {runLabel(run)}</strong>
        <p className="small muted">{run.provider} · {run.model} · {run.attempts} lượt · {run.rating ? run.rating + "★" : "chưa chấm"}</p>
        <Findings items={run.findings} />
        <RunOutput run={run} />
        {run.note && <p>{run.note}</p>}
      </div>)}
    </div>
  </div>;
}

function Stars({ value, onChange }: { value: number | null; onChange: (value: number | null) => void }) {
  return (
    <span className="stars">
      {[1, 2, 3, 4, 5].map((star) => (
        <button key={star} className={value !== null && star <= value ? "on" : ""} title={`${star} sao`} onClick={() => onChange(value === star ? null : star)}>★</button>
      ))}
    </span>
  );
}

function messageText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((part) => (part?.type === "text" ? part.text : `[ảnh: ${part?.path}]`)).join("\n");
  return "";
}

/** One run in full: inputs, every exchange with the model, the checks, and the user's verdict. */
function RunDetail({ id, onRated }: { id: string; onRated: () => void }) {
  const detail = useLoad(() => api.run(id), [id]);
  const [note, setNote] = useState("");
  const [rating, setRating] = useState<number | null>(null);
  const action = useAction();
  useEffect(() => {
    if (detail.data) {
      setNote(detail.data.run.note);
      setRating(detail.data.run.rating);
    }
  }, [detail.data]);
  if (!detail.data) return <ErrorBox message={detail.error} />;
  const { run, calls }: { run: Run; calls: LlmCallRecord[] } = detail.data;
  const save = (next: number | null) => action.run(async () => {
    setRating(next);
    await api.rateRun(run.id, next, note);
    onRated();
  });

  return (
    <div className="card">
      <div className="row">
        <strong>Lần chạy {new Date(run.createdAt).toLocaleString("vi-VN")}</strong>
        <span className={`pill ${runLabel(run) === "cần sửa" ? "warn" : run.status}`}>{runLabel(run)}</span>
        <span className="muted small">{run.provider}{run.model ? ` · ${run.model}` : ""} · {run.attempts} lượt · prompt {run.promptHash.slice(0, 7)}{run.inputTokens ? ` · ${run.inputTokens}+${run.outputTokens} token` : ""}</span>
      </div>
      <ErrorBox message={run.error ?? ""} />
      <Findings items={run.findings} />
      <div className="row" style={{ margin: "8px 0" }}>
        <span className="muted">Chấm kết quả:</span>
        <Stars value={rating} onChange={save} />
        <input type="text" className="grow" placeholder="Ghi chú: điểm tốt, điểm chưa đạt (dùng khi so sánh các phiên bản prompt)" value={note} onChange={(event) => setNote(event.target.value)} onBlur={() => note !== run.note && save(rating)} />
      </div>
      {run.output && <details open><summary>Kết quả được giữ lại</summary><RunOutput run={run} /></details>}
      <h3>Biến đưa vào prompt</h3>
      {Object.entries(run.variables).filter(([, value]) => value).map(([name, value]) => (
        <details key={name}><summary><code>{`{{${name}}}`}</code> <span className="muted small">{value.length > 80 ? `${value.length} ký tự` : value}</span></summary>{value.length > 80 && <pre>{value}</pre>}</details>
      ))}
      {calls.length > 0 && <h3>Trao đổi với model</h3>}
      {calls.map((call) => {
        const messages = Array.isArray(call.messages) ? (call.messages as Array<{ role: string; content: unknown }>) : [];
        const last = messages[messages.length - 1];
        return (
          <details key={call.id} open={calls.length === 1}>
            <summary>Lượt {call.attempt}{call.error ? " · lỗi" : ""} <span className="muted small">{(call.latencyMs / 1000).toFixed(1)} giây</span></summary>
            {call.attempt > 1 && last && <><p className="small muted">Yêu cầu sửa gửi cho model:</p><pre>{messageText(last.content)}</pre></>}
            {call.attempt === 1 && messages.map((message, index) => (
              <details key={index}><summary className="small muted">{message.role}</summary><pre>{messageText(message.content)}</pre></details>
            ))}
            <p className="small muted">Model trả lời:</p>
            <pre>{call.error ?? call.response}</pre>
          </details>
        );
      })}
    </div>
  );
}

export function PromptsPage({ selected }: { selected?: string }) {
  const skills = useLoad(api.skills, []);
  const id = selected ?? skills.data?.find((skill) => skill.id === "script.write")?.id ?? skills.data?.[0]?.id;
  const view = useLoad(() => (id ? api.skill(id) : Promise.resolve(null)), [id]);
  const runs = useLoad(() => (id ? api.runs(`?skillId=${id}`) : Promise.resolve([] as RunSummary[])), [id]);
  const jobs = useLoad(() => api.jobs(), [id]);
  const [body, setBody] = useState("");
  const [compare, setCompare] = useState("");
  const [openRun, setOpenRun] = useState("");
  const [oldVersion, setOldVersion] = useState<{ hash: string; body: string } | null>(null);
  const action = useAction();

  useEffect(() => {
    if (view.data) setBody(view.data.skill.body);
    setOldVersion(null);
  }, [view.data?.currentHash, id]);
  useEffect(() => setOpenRun(""), [id]);
  useEffect(() => setCompare(""), [openRun]);
  useJobEvents((job) => job.status === "done" || job.status === "failed" || job.status === "cancelled", () => {
    void runs.reload();
    void view.reload();
    void jobs.reload();
  });

  if (!skills.data) return <ErrorBox message={skills.error} />;
  const dirty = view.data ? body !== view.data.skill.body : false;
  const save = () => action.run(async () => {
    view.setData(await api.saveSkill(id!, body));
  });
  const source = runs.data?.find((run) => openRun ? run.id === openRun : run.replayable && run.status !== "running");
  const pending = jobs.data?.find((job) => job.stage === "replay" && (job.status === "queued" || job.status === "running") &&
    runs.data?.some((r) => r.id === job.params.runId));
  const rerun = () => action.run(async () => {
    await api.startJob("replay", { runId: source!.id });
    await jobs.reload();
  });

  return (
    <>
      <h1>Prompt</h1>
      <p className="muted">
        Mỗi bước dùng một prompt, lưu thành file trong thư mục <code>skills/</code>. Sửa prompt, chạy lại cùng đầu vào, so kết quả và chấm điểm: mỗi lần chạy được gắn với đúng phiên bản prompt đã dùng.
      </p>
      <div className="row" style={{ marginBottom: 12 }}>
        {skills.data.map((skill) => (
          <a key={skill.id} href={`#/prompts/${skill.id}`} className="pill" style={skill.id === id ? { color: "var(--accent)", borderColor: "var(--accent)" } : undefined}>{skill.title}</a>
        ))}
      </div>
      <ErrorBox message={view.error || action.error || jobs.data?.find((job) =>
        job.stage === "replay" && source?.id === job.params.runId)?.error || ""} />
      {view.data && (
        <div className="row top">
          <div className="grow">
            <div className="card">
              <div className="row">
                <strong>{view.data.skill.id}</strong>
                <span className="muted small">{view.data.skill.description}</span>
              </div>
              <p className="small muted">Biến dùng được: {view.data.skill.variables.map((name) => `{{${name}}}`).join(" ")}. Khối <code>{"{{#tên}}…{{/tên}}"}</code> chỉ hiện khi biến có nội dung.</p>
              <textarea className="code" rows={30} value={body} onChange={(event) => setBody(event.target.value)} spellCheck={false} />
              <div className="row" style={{ marginTop: 8 }}>
                <button className="primary" disabled={!dirty || action.busy} onClick={save}>Lưu thành phiên bản mới</button>
                {dirty && <button onClick={() => setBody(view.data!.skill.body)}>Bỏ thay đổi</button>}
                <button disabled={!source?.replayable || source.status === "running" || Boolean(pending) || dirty || action.busy} onClick={rerun} title="Giữ nguyên đầu vào và tiêu chí kiểm tra, không thay đổi dự án">{openRun ? "Thử lại lần đã chọn" : "Thử lại đầu vào gần nhất"}</button>
                {pending && <><a href="#/inbox">Hộp thư LLM</a><button onClick={() => action.run(() => api.cancelJob(pending.id))}>Dừng thử</button></>}
              </div>
              <div className="small muted">
                {source && !source.replayable ? "Lần này chưa lưu đủ dữ liệu để thử lại." : "Thử prompt giữ nguyên đầu vào và tiêu chí kiểm tra. Kết quả chỉ lưu ở Lần chạy."}
              </div>
            </div>
            {oldVersion && (
              <div className="card">
                <div className="row">
                  <strong>Phiên bản {oldVersion.hash.slice(0, 7)}</strong>
                  <button className="right" onClick={() => setBody(oldVersion.body)}>Đưa vào ô soạn</button>
                  <button onClick={() => setOldVersion(null)}>Đóng</button>
                </div>
                <pre>{oldVersion.body}</pre>
              </div>
            )}
            {openRun && compare && openRun !== compare && <Comparison first={openRun} second={compare} />}
            {openRun && <RunDetail key={openRun} id={openRun} onRated={() => { void runs.reload(); void view.reload(); }} />}
          </div>
          <div style={{ width: 330, maxWidth: "100%" }}>
            <div className="card">
              <h3 style={{ marginTop: 0 }}>Phiên bản</h3>
              {view.data.versions.map((version) => (
                <p key={version.hash} className="small">
                  <button className="link" onClick={() => api.prompt(version.hash).then((item) => setOldVersion({ hash: item.hash, body: item.body }))}><code>{version.hash.slice(0, 7)}</code></button>
                  {version.hash === view.data!.currentHash && <span className="pill ok" style={{ marginLeft: 6 }}>đang dùng</span>}
                  <br />
                  <span className="muted">{new Date(version.createdAt).toLocaleString("vi-VN")} · {version.runs} lần chạy{version.runs ? `, ${version.ok} đạt` : ""}{version.rating !== null ? ` · ${version.rating.toFixed(1)}★` : ""}</span>
                </p>
              ))}
            </div>
            <div className="card">
              <h3 style={{ marginTop: 0 }}>Lần chạy</h3>
              {runs.data?.length === 0 && <p className="muted small">Chưa có lần chạy nào.</p>}
              {runs.data?.map((run) => (
                <p key={run.id} className="small">
                  <button className="link" onClick={() => setOpenRun(run.id)}>{new Date(run.createdAt).toLocaleString("vi-VN")}</button>
                  {openRun && run.id !== openRun && run.inputHash && run.inputHash === source?.inputHash &&
                    <button className="link" style={{ marginLeft: 8 }} onClick={() => setCompare(compare === run.id ? "" : run.id)}>{compare === run.id ? "Đóng so sánh" : "So sánh"}</button>}
                  <br />
                  <span className={`pill ${runLabel(run) === "cần sửa" ? "warn" : run.status}`}>{runLabel(run)}</span>
                  <span className="muted"><code>{run.promptHash.slice(0, 7)}</code> · {run.attempts} lượt{run.findings.filter((finding) => finding.level !== "info").length ? ` · ${run.findings.filter((finding) => finding.level !== "info").length} cảnh báo` : ""}{run.rating ? ` · ${run.rating}★` : ""}</span>
                </p>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
