import { useEffect, useState } from "react";
import { type Beat, CAMERA_MOVES, SHOTS, type Storyboard, TRANSITIONS, VISUAL_KINDS } from "@studio/core/domain";
import { api, type Artifact } from "../../api.ts";
import { ErrorBox, Findings, ProviderSelect, VersionSelect } from "../../components/common.tsx";
import { useAction } from "../../lib/hooks.ts";
import type { TabProps } from "../ProjectPage.tsx";

const KIND_LABELS: Record<(typeof VISUAL_KINDS)[number], string> = { footage: "Cảnh quay", image: "Ảnh tĩnh", text: "Thẻ chữ", title: "Bảng tiêu đề" };

export function StoryboardTab({ view, status, busy, start, reload }: TabProps) {
  const latest = view.latest.storyboard;
  const [shown, setShown] = useState<Artifact<Storyboard> | null>(latest);
  const [beats, setBeats] = useState<Beat[]>(latest?.data.beats ?? []);
  const [feedback, setFeedback] = useState("");
  const [provider, setProvider] = useState("");
  const action = useAction();

  useEffect(() => {
    setShown(latest);
    setBeats(latest?.data.beats ?? []);
  }, [latest?.id]);

  const isLatest = shown?.id === latest?.id;
  const dirty = Boolean(shown && JSON.stringify(beats) !== JSON.stringify(shown.data.beats));
  const stale = Boolean(latest && view.latest.script && latest.basedOn.script !== view.latest.script.id);
  const pick = (id: string) => action.run(async () => {
    const artifact = await api.artifact<Storyboard>(id);
    setShown(artifact);
    setBeats(artifact.data.beats);
  });
  const save = () => action.run(async () => {
    await api.saveStoryboard(view.project.id, { beats });
    await reload();
  });
  const update = (index: number, patch: Partial<Beat>) => setBeats(beats.map((beat, at) => (at === index ? { ...beat, ...patch } : beat)));
  const updateVisual = (index: number, patch: Partial<Beat["visual"]>) => update(index, { visual: { ...beats[index]!.visual, ...patch } });
  /** Joins a beat into the one before it: their words become one beat with the earlier picture. */
  const mergeUp = (index: number) => {
    const previous = beats[index - 1]!;
    const merged = { ...previous, text: `${previous.text} ${beats[index]!.text}`.trim() };
    setBeats([...beats.slice(0, index - 1), merged, ...beats.slice(index + 1)]);
  };

  return (
    <>
      <div className="card">
        <div className="row">
          <button className="primary" disabled={busy || !view.latest.script} onClick={() => start("storyboard", { feedback, provider }).then((ok) => ok && setFeedback(""))}>{latest ? "Phân cảnh lại" : "Phân cảnh"}</button>
          <ProviderSelect status={status} value={provider} onChange={setProvider} />
          {!view.latest.script && <span className="muted">Cần có kịch bản trước.</span>}
          <span className="right" />
          {shown && <VersionSelect versions={view.versions.storyboard} value={shown.id} onChange={pick} />}
        </div>
        {latest && (
          <textarea style={{ marginTop: 10 }} rows={2} placeholder="Góp ý cho lần phân cảnh lại (tùy chọn), ví dụ: cắt nhanh hơn ở phần mở, dùng nhiều cận cảnh, ít thẻ chữ" value={feedback} onChange={(event) => setFeedback(event.target.value)} />
        )}
      </div>
      <ErrorBox message={action.error} />
      {stale && <div className="notice">Kịch bản đã đổi sau lần phân cảnh này. Hãy phân cảnh lại để lời thoại khớp.</div>}
      {shown && (
        <div className="card">
          {!isLatest && <div className="notice">Đang xem phiên bản cũ v{shown.version}.</div>}
          <Findings items={shown.findings} />
          <table className="board">
            <thead>
              <tr><th></th><th>Lời thoại</th><th>Hình ảnh / Chữ trên màn hình</th></tr>
            </thead>
            <tbody>
              {beats.map((beat, index) => {
                const needsQuery = beat.visual.kind === "footage" || beat.visual.kind === "image";
                return (
                  <tr key={index}>
                    <td className="id">
                      {beat.id || `b${index + 1}`}<br />{beat.sectionId}
                      {index > 0 && beats[index - 1]!.sectionId === beat.sectionId && beats[index - 1]!.speaker === beat.speaker && (
                        <><br /><button className="link small" title="Gộp lời của beat này vào beat phía trên" onClick={() => mergeUp(index)}>gộp lên</button></>
                      )}
                    </td>
                    <td className="speech">
                      {beat.speaker && <span className="speaker">{beat.speaker}: </span>}
                      {beat.text || <span className="muted">(không lời)</span>}
                    </td>
                    <td>
                      <div className="row" style={{ marginBottom: 6 }}>
                        <select style={{ width: 130 }} value={beat.visual.kind} onChange={(event) => updateVisual(index, { kind: event.target.value as Beat["visual"]["kind"] })}>
                          {VISUAL_KINDS.map((kind) => <option key={kind} value={kind}>{KIND_LABELS[kind]}</option>)}
                        </select>
                        <select style={{ width: 100 }} value={beat.visual.shot} title="Cỡ cảnh" onChange={(event) => updateVisual(index, { shot: event.target.value as Beat["visual"]["shot"] })}>
                          {SHOTS.map((shot) => <option key={shot}>{shot}</option>)}
                        </select>
                        <select style={{ width: 110 }} value={beat.visual.camera} title="Chuyển động máy" onChange={(event) => updateVisual(index, { camera: event.target.value as Beat["visual"]["camera"] })}>
                          {CAMERA_MOVES.map((move) => <option key={move}>{move}</option>)}
                        </select>
                        <select style={{ width: 100 }} value={beat.transition} title="Chuyển cảnh vào beat này" onChange={(event) => update(index, { transition: event.target.value as Beat["transition"] })}>
                          {TRANSITIONS.map((transition) => <option key={transition}>{transition}</option>)}
                        </select>
                      </div>
                      <textarea rows={2} placeholder="Người xem thấy gì" value={beat.visual.description} onChange={(event) => updateVisual(index, { description: event.target.value })} />
                      <div className="row" style={{ marginTop: 6 }}>
                        {needsQuery && <input type="text" className="grow" placeholder="Từ khóa tìm footage (tiếng Anh)" value={beat.visual.query} onChange={(event) => updateVisual(index, { query: event.target.value })} />}
                        <input type="text" className="grow" placeholder={needsQuery ? "Chữ trên màn hình (thường để trống)" : "Chữ hiện trên thẻ"} value={beat.onScreenText} onChange={(event) => update(index, { onScreenText: event.target.value })} />
                      </div>
                      {needsQuery && <details><summary>Prompt tạo hình</summary>
                        <textarea rows={3} placeholder="Mô tả để tạo hình" value={beat.visual.prompt} onChange={(event) => updateVisual(index, { prompt: event.target.value })} />
                      </details>}
                      {beat.note && <p className="small muted">Ghi chú: {beat.note}</p>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="row" style={{ marginTop: 12 }}>
            <button className="primary" disabled={action.busy || (!dirty && isLatest)} onClick={save}>{isLatest ? "Lưu bản sửa tay" : "Dùng phiên bản này"}</button>
            {dirty && <span className="muted small">Có thay đổi chưa lưu. Lời thoại lấy nguyên văn từ kịch bản: muốn đổi chữ, sửa ở tab Kịch bản.</span>}
          </div>
        </div>
      )}
    </>
  );
}
