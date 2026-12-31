import { useEffect, useState } from "react";
import type { Blueprint } from "@studio/core/domain";
import { api, type BlueprintRecord, type Job, type Status } from "../api.ts";
import { ErrorBox, Field, Findings, JobStatus, ProviderSelect } from "../components/common.tsx";
import { useAction, useJobEvents, useLoad } from "../lib/hooks.ts";

function List({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <>
      <h3>{title}</h3>
      <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6 }}>{items.map((item, index) => <li key={index}>{item}</li>)}</ul>
    </>
  );
}

function Lines({ title, pairs }: { title: string; pairs: Array<[string, string | number]> }) {
  const shown = pairs.filter(([, value]) => value !== "" && value !== 0);
  if (!shown.length) return null;
  return (
    <>
      <h3>{title}</h3>
      {shown.map(([label, value]) => <p key={label}><span className="muted">{label}:</span> {value}</p>)}
    </>
  );
}

function BlueprintView({ record, onChanged }: { record: BlueprintRecord; onChanged: () => void }) {
  const data: Blueprint = record.data;
  const [editing, setEditing] = useState(false);
  const [json, setJson] = useState("");
  const action = useAction();
  useEffect(() => setEditing(false), [record.id]);

  const save = () => action.run(async () => {
    await api.saveBlueprint(record.id, JSON.parse(json));
    setEditing(false);
    onChanged();
  });
  const remove = () => action.run(async () => {
    await api.deleteBlueprint(record.id);
    window.location.hash = "#/blueprints";
    onChanged();
  });

  return (
    <div className="card">
      <div className="row">
        <h2 style={{ margin: 0 }}>{data.name}</h2>
        <span className="right" />
        <button onClick={() => { setJson(JSON.stringify(data, null, 2)); setEditing(!editing); }}>{editing ? "Đóng sửa" : "Sửa"}</button>
        <button className="danger" disabled={action.busy} onClick={remove}>Xóa</button>
      </div>
      <p className="muted small">
        {record.sourceTitle || "Không có tiêu đề"}{record.sourceUrl && <> · <a href={record.sourceUrl} target="_blank" rel="noreferrer">video gốc</a></>}
        {record.metrics && <> · {record.metrics.words} từ{record.metrics.wordsPerMinute ? ` · ${record.metrics.wordsPerMinute} từ/phút` : ""}{record.metrics.durationSec ? ` · ${record.metrics.durationSec} giây` : ""}</>}
        {record.author === "user" && " · đã sửa tay"}
      </p>
      <ErrorBox message={action.error} />
      <Findings items={record.findings} />
      {editing ? (
        <>
          <p className="small muted">Sửa trực tiếp JSON. Khi lưu, chương trình kiểm tra lại cấu trúc và các câu trích.</p>
          <textarea className="code" rows={28} value={json} onChange={(event) => setJson(event.target.value)} />
          <div className="row" style={{ marginTop: 8 }}><button className="primary" disabled={action.busy} onClick={save}>Lưu</button></div>
        </>
      ) : (
        <>
          <p>{data.summary}</p>
          <Lines title="Khán giả" pairs={[["Ai xem", data.audience.who], ["Họ cần", data.audience.need], ["Đã biết", data.audience.level]]} />
          <Lines title="Nội dung" pairs={[["Lời hứa", data.content.promise], ["Loại", data.content.type], ["Cách kết", data.content.ending]]} />
          <h3>Cấu trúc</h3>
          <table className="board">
            <tbody>
              {data.content.structure.map((part, index) => (
                <tr key={index}><td className="id">{Math.round(part.percent)}%</td><td style={{ width: "22%" }}><strong>{part.name}</strong><br /><span className="muted">{part.job}</span></td><td>{part.technique}</td></tr>
              ))}
            </tbody>
          </table>
          <List title="Kiểu mở đầu" items={data.content.hookPatterns} />
          <List title="Cách giữ chân người xem" items={data.content.retentionDevices} />
          <Lines title="Giọng" pairs={[["Vai", data.voice.persona], ["Tông", data.voice.tone], ["Xưng hô", data.voice.address], ["Câu", data.voice.sentenceStyle], ["Từ vựng", data.voice.vocabulary], ["Cụm từ đặc trưng", data.voice.signaturePhrases.join(" · ")]]} />
          <List title="Thủ pháp" items={data.voice.rhetoricalDevices} />
          <Lines title="Nhịp" pairs={[["Tốc độ nói (từ/phút)", data.pacing.wordsPerMinute], ["Giây mỗi hình", data.pacing.beatSeconds], ["Nhịp", data.pacing.rhythm]]} />
          <Lines title="Hình ảnh" pairs={[["Phong cách", data.visuals.style], ["Cỡ cảnh", data.visuals.shotTypes.join(", ")], ["Chữ trên màn hình", data.visuals.onScreenText], ["Màu", data.visuals.color], ["Chuyển cảnh", data.visuals.transitions], ["Bối cảnh", data.visuals.settings.join(", ")]]} />
          <List title="Nhân vật trên hình" items={data.visuals.characters.map((item) => `${item.name}: ${item.role}. ${item.look}`)} />
          <Lines title="Âm thanh" pairs={[["Nhạc", data.audio.music], ["Hiệu ứng", data.audio.soundEffects], ["Cách đọc", data.audio.delivery]]} />
          <h3>Dàn ý mẫu cho kịch bản mới</h3>
          <table className="board">
            <tbody>
              {data.scriptTemplate.map((part, index) => (
                <tr key={index}><td className="id">{Math.round(part.percent)}%</td><td style={{ width: "22%" }}><strong>{part.section}</strong><br /><span className="muted">{part.goal}</span></td><td>{part.instructions}</td></tr>
              ))}
            </tbody>
          </table>
          <List title="Quy trình làm" items={data.recipe} />
          <List title="Nên" items={data.dos} />
          <List title="Tránh" items={data.donts} />
          <List title="Bằng chứng từ transcript" items={data.evidence.map((item) => `${item.claim}: “${item.quote}”`)} />
          <List title="Chưa xác định được" items={data.unknowns} />
        </>
      )}
    </div>
  );
}

export function BlueprintsPage({ selected, status }: { selected?: string; status: Status | null }) {
  const list = useLoad(api.blueprints, []);
  const current = useLoad(() => (selected ? api.blueprint(selected) : Promise.resolve(null)), [selected]);
  const [form, setForm] = useState({ url: "", transcript: "", title: "", notes: "", provider: "" });
  const [job, setJob] = useState<Job>();
  const action = useAction();

  useJobEvents((update) => update.stage === "extract", (update) => {
    setJob(update);
    if (update.status === "done") {
      void list.reload();
      window.location.hash = `#/blueprints/${(update.result as { blueprintId: string }).blueprintId}`;
    }
  });
  const start = () => action.run(async () => setJob(await api.startJob("extract", form)));
  const running = job?.status === "running" || job?.status === "queued";

  return (
    <>
      <h1>Blueprint</h1>
      <p className="muted">Blueprint là bản mô tả cách một video mẫu được làm: cấu trúc, giọng, nhịp, hình. Kịch bản và phân cảnh của dự án làm theo blueprint được chọn.</p>
      <div className="card">
        <h2 style={{ marginTop: 0 }}>Trích xuất từ video mẫu</h2>
        <div className="grid2">
          <Field label="Link YouTube (chương trình tự lấy phụ đề nếu mạng cho phép)"><input type="text" value={form.url} onChange={(event) => setForm({ ...form, url: event.target.value })} placeholder="https://www.youtube.com/watch?v=..." /></Field>
          <Field label="Tiêu đề (tùy chọn)"><input type="text" value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} /></Field>
        </div>
        <Field label="Hoặc dán transcript: bản chép từ YouTube, SRT, VTT, hoặc văn bản thường">
          <textarea rows={5} value={form.transcript} onChange={(event) => setForm({ ...form, transcript: event.target.value })} />
        </Field>
        <Field label="Ghi chú của bạn về hình ảnh, âm nhạc, cách dựng (transcript không chứa những thứ này)">
          <textarea rows={2} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} />
        </Field>
        <div className="row">
          <button className="primary" disabled={action.busy || running || (!form.url.trim() && !form.transcript.trim())} onClick={start}>Trích xuất</button>
          <ProviderSelect status={status} value={form.provider} onChange={(provider) => setForm({ ...form, provider })} />
        </div>
      </div>
      <ErrorBox message={action.error || list.error || current.error} />
      <JobStatus job={job} manual={(form.provider || status?.llm.default) === "manual"} />
      <div className="row" style={{ marginBottom: 12 }}>
        {list.data?.map((item) => (
          <a key={item.id} href={`#/blueprints/${item.id}`} className="pill" style={selected === item.id ? { color: "var(--accent)", borderColor: "var(--accent)" } : undefined}>{item.name}</a>
        ))}
      </div>
      {current.data && <BlueprintView record={current.data} onChanged={() => { void list.reload(); void current.reload(); }} />}
    </>
  );
}
