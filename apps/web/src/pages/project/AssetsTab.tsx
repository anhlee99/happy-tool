import { useState } from "react";
import { useAction } from "../../lib/hooks.ts";
import { api, fileUrl } from "../../api.ts";
import { ErrorBox, Findings } from "../../components/common.tsx";
import type { TabProps } from "../ProjectPage.tsx";

export function AssetsTab({ view, status, busy: running, start, reload }: TabProps) {
  const [reviewVisuals, setReview] = useState(false);
  const upload = useAction();
  const processing = running || upload.busy;
  const board = view.latest.storyboard;
  const assets = view.latest.assets;
  const byBeat = new Map(assets?.data.beats.map((item) => [item.beatId, item]) ?? []);
  const stale = Boolean(assets && board && assets.basedOn.storyboard !== board.id);
  const outdated = Boolean(board && view.latest.script && board.basedOn.script !== view.latest.script.id);
  const busy = processing || outdated;
  const sources = status?.footage ?? [];
  const usable = sources.filter((source) => !source.unavailable);

  return (
    <>
      <div className="card">
        <div className="row">
          <button className="primary" disabled={busy || !board} onClick={() => start("assets", { reviewVisuals })}>{assets ? "Cập nhật tài nguyên" : "Tạo giọng đọc và tìm footage"}</button>
          {assets && <button disabled={busy} onClick={() => start("assets", { refreshVisuals: true, reviewVisuals })}>Tìm lại hình stock</button>}
          {!board && <span className="muted">Cần có storyboard trước.</span>}
        </div>
        <label className="small"><input type="checkbox" checked={reviewVisuals} disabled={busy} onChange={(e) => setReview(e.target.checked)} /> Dùng LLM chọn hình từ mô tả ứng viên. Chế độ manual sẽ hỏi qua Hộp thư cho từng cảnh cần tìm.</label>
        <p className="small muted">
          Giọng đọc: {view.channel.kit.voice.provider || status?.tts.default}. Nguồn hình đang dùng: {usable.map((source) => source.id).join(", ") || "không có"}.
          {sources.filter((source) => source.unavailable).map((source) => ` ${source.id}: ${source.unavailable}`)}
          {" "}Phần không đổi được dùng lại: giọng đọc giữ nguyên khi lời không đổi, hình giữ nguyên khi từ khóa không đổi.
        </p>
      </div>
      <ErrorBox message={upload.error} />
      {upload.busy && <p>Đang xử lý tệp…</p>}
      {outdated && <div className="notice">Kịch bản đã đổi. Hãy phân cảnh lại trước khi tạo tài nguyên.</div>}
      {stale && <div className="notice">Storyboard đã đổi sau lần tạo tài nguyên này. Bấm “Cập nhật tài nguyên” trước khi dựng.</div>}
      {assets && <Findings items={assets.findings} />}
      {board && assets && (
        <div className="beats">
          {board.data.beats.map((beat) => {
            const item = byBeat.get(beat.id);
            const visual = item?.visual;
            const isCard = beat.visual.kind === "text" || beat.visual.kind === "title";
            return (
              <div className="beat" key={beat.id}>
                {visual ? (
                  <div className="thumb">
                    {visual.kind === "video"
                      ? <video src={fileUrl(visual.path)} muted loop playsInline preload="metadata" onMouseEnter={(event) => void event.currentTarget.play()} onMouseLeave={(event) => event.currentTarget.pause()} />
                      : <img src={fileUrl(visual.path)} loading="lazy" alt={beat.visual.description} />}
                  </div>
                ) : (
                  <div className="thumb card">{isCard ? beat.onScreenText || beat.text || view.project.title : "Chưa có hình: sẽ dùng thẻ chữ"}</div>
                )}
                <div className="body">
                  <div className="row">
                    <strong>{beat.id}</strong>
                    <span className="muted">{item?.voice ? `${item.voice.seconds.toFixed(1)} giây` : beat.text ? "chưa có giọng" : "không lời"}</span>
                    {!isCard && <button className="link right" disabled={busy} title="Bỏ hình này và tìm hình khác" onClick={() => start("assets", { refreshVisuals: true, reviewVisuals, beatIds: [beat.id] })}>đổi hình</button>}
                  </div>
                  <div>{beat.text || <span className="muted">(không lời)</span>}</div>
                  {!isCard && <button disabled={busy || stale} onClick={() => start("assets", { illustration: { beatId: beat.id, version: assets.id } })}>Tạo ảnh · {status?.imageProvider ?? "manual"}</button>}
                  {visual?.generation && <details><summary>Prompt đã tạo ảnh · {visual.generation.provider}</summary><pre>{visual.generation.prompt}</pre></details>}
                  {!isCard && <label className="small">Thay hình · JPEG, PNG, MP4 (tối đa 100 MB)
                    <input type="file" accept="image/jpeg,image/png,video/mp4" disabled={busy || stale}
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (file) void upload.run(async () => {
                          if (file.size > 100 * 1024 * 1024) throw new Error("Tệp vượt quá 100 MB.");
                          await api.uploadVisual(view.project.id, beat.id, assets.id, file);
                          await reload();
                        });
                      }} />
                  </label>}
                  {visual?.provider === "upload" ? <div>{visual.generation ? "Ảnh minh họa" : "Tệp của bạn"} · {visual.title}</div> : visual && (
                    <div className="muted">
                      {visual.kind === "video" ? "Video" : "Ảnh"} · {visual.provider} · <a href={visual.sourceUrl} target="_blank" rel="noreferrer" title={visual.title}>nguồn</a> · {visual.license || "không rõ giấy phép"}
                      <br />tìm bằng “{visual.query}”
                    </div>
                  )}
                  {item?.problems.map((problem, index) => <div key={index} style={{ color: "var(--warn)" }}>{problem}</div>)}
                  {item?.voice && <audio controls preload="none" src={fileUrl(item.voice.path)} />}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
