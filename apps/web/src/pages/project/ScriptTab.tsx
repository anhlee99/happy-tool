import { useEffect, useState } from "react";
import { countWords, type Script } from "@studio/core/domain";
import { api, type Artifact } from "../../api.ts";
import { ErrorBox, Field, Findings, ProviderSelect, VersionSelect } from "../../components/common.tsx";
import { useAction } from "../../lib/hooks.ts";
import type { TabProps } from "../ProjectPage.tsx";

export function ScriptTab({ view, status, busy, start, reload }: TabProps) {
  const latest = view.latest.script;
  const [shown, setShown] = useState<Artifact<Script> | null>(latest);
  const [draft, setDraft] = useState<Script | null>(latest?.data ?? null);
  const [feedback, setFeedback] = useState("");
  const [provider, setProvider] = useState("");
  const action = useAction();

  // A new version (from a run or an edit) replaces whatever was on screen.
  useEffect(() => {
    setShown(latest);
    setDraft(latest?.data ?? null);
  }, [latest?.id]);

  const isLatest = shown?.id === latest?.id;
  const dirty = Boolean(shown && draft && JSON.stringify(draft) !== JSON.stringify(shown.data));
  const pick = (id: string) => action.run(async () => {
    const artifact = await api.artifact<Script>(id);
    setShown(artifact);
    setDraft(artifact.data);
  });
  const save = () => action.run(async () => {
    await api.saveScript(view.project.id, draft);
    await reload();
  });
  const setLine = (sectionIndex: number, lineIndex: number, patch: { speaker?: string; text?: string }) => {
    if (!draft) return;
    setDraft({
      ...draft,
      sections: draft.sections.map((section, at) => (at !== sectionIndex ? section : { ...section, lines: section.lines.map((line, index) => (index === lineIndex ? { ...line, ...patch } : line)) })),
    });
  };
  const words = draft ? countWords(draft.sections.flatMap((section) => section.lines).map((line) => line.text).join(" ")) : 0;

  return (
    <>
      <div className="card">
        <div className="row">
          <button className="primary" disabled={busy || !view.project.idea.trim()} onClick={() => start("script", { provider })}>{latest ? "Viết lại từ đầu" : "Viết kịch bản"}</button>
          <ProviderSelect status={status} value={provider} onChange={setProvider} />
          {!view.project.idea.trim() && <span className="muted">Nhập ý tưởng ở tab Ý tưởng trước.</span>}
          <span className="right" />
          {shown && <VersionSelect versions={view.versions.script} value={shown.id} onChange={pick} />}
        </div>
        {latest && (
          <div className="row top" style={{ marginTop: 10 }}>
            <textarea className="grow" rows={2} placeholder="Góp ý để sửa kịch bản hiện tại, ví dụ: mở đầu gắt hơn, bỏ đoạn về lịch sử, thêm ví dụ cho người đi làm" value={feedback} onChange={(event) => setFeedback(event.target.value)} />
            <button disabled={action.busy || !feedback.trim() || view.channel.kit.lessons.includes(feedback.trim())}
              title="Áp dụng góp ý này cho những kịch bản sau của kênh"
              onClick={() => action.run(async () => {
                await api.remember(view.channel.id, feedback.trim());
                await reload();
              })}>{view.channel.kit.lessons.includes(feedback.trim()) ? "Đã ghi nhớ" : "Ghi nhớ cho kênh"}</button>
            <button disabled={busy || !feedback.trim()} onClick={() => start("script", { feedback, provider }).then((ok) => ok && setFeedback(""))}>Sửa theo góp ý</button>
          </div>
        )}
      </div>
      <ErrorBox message={action.error} />
      {shown && draft && (
        <div className="card">
          {!isLatest && <div className="notice">Đang xem phiên bản cũ v{shown.version}. Lưu sẽ tạo phiên bản mới nhất từ nội dung này.</div>}
          <Findings items={shown.findings} />
          <Field label="Tiêu đề"><input type="text" value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></Field>
          {draft.titleOptions.length > 0 && <p className="small muted">Tiêu đề khác: {draft.titleOptions.join(" · ")}</p>}
          {draft.logline && <p className="muted">{draft.logline}</p>}
          {draft.sections.map((section, sectionIndex) => (
            <div key={section.id}>
              <h3>{section.id} · {section.name} <span className="small" style={{ fontWeight: 400 }}>{section.purpose}</span></h3>
              {section.lines.map((line, lineIndex) => (
                <div className="row top" key={lineIndex} style={{ marginBottom: 6 }}>
                  {(line.speaker || view.channel.kit.characters.length > 0) && (
                    <select style={{ width: 130 }} value={line.speaker} onChange={(event) => setLine(sectionIndex, lineIndex, { speaker: event.target.value })}>
                      <option value="">Người dẫn</option>
                      {[...new Set([...view.channel.kit.characters.map((character) => character.name), line.speaker].filter(Boolean))].map((name) => <option key={name}>{name}</option>)}
                    </select>
                  )}
                  <textarea className="grow" rows={Math.max(2, Math.ceil(line.text.length / 110))} value={line.text} onChange={(event) => setLine(sectionIndex, lineIndex, { text: event.target.value })} />
                </div>
              ))}
              {section.visualIdea && <p className="small muted">Ý hình: {section.visualIdea}</p>}
            </div>
          ))}
          {draft.factsToVerify.length > 0 && (
            <>
              <h3>Cần kiểm chứng trước khi đăng</h3>
              <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6 }}>{draft.factsToVerify.map((fact, index) => <li key={index}>{fact}</li>)}</ul>
            </>
          )}
          {draft.notes && <p className="small muted">Ghi chú của người viết: {draft.notes}</p>}
          <div className="row" style={{ marginTop: 12 }}>
            <button className="primary" disabled={action.busy || (!dirty && isLatest)} onClick={save}>{isLatest ? "Lưu bản sửa tay" : "Dùng phiên bản này"}</button>
            <span className="muted small">{words} từ</span>
            {dirty && <span className="muted small">Có thay đổi chưa lưu. Sửa kịch bản xong cần phân cảnh lại.</span>}
          </div>
        </div>
      )}
    </>
  );
}
