import { PublishPanel } from "./PublishPanel.tsx";
import { useState } from "react";
import type { CutItem } from "@studio/core/domain";
import { Player } from "@remotion/player";
import { VideoComposition } from "@studio/renderer/composition";
import { fileUrl } from "../../api.ts";
import { Findings, seconds } from "../../components/common.tsx";
import type { TabProps } from "../ProjectPage.tsx";

export function RenderTab({ view, busy, start }: TabProps) {
  const { timeline, render, assets, storyboard } = view.latest;
  const saved = timeline?.basedOn.storyboard === storyboard?.id ? timeline?.data.cut : undefined;
  const all = (storyboard?.data.beats ?? []).map((b): CutItem => ({ beatId: b.id }));
  const [edited, setEdited] = useState<CutItem[] | null>(null);
  const cut = edited ?? saved ?? all;
  const options = edited || saved ? { cut, boardId: storyboard?.id } : {};
  const move = (i: number, offset: number) => {
    const next = cut.slice();
    next.splice(i + offset, 0, ...next.splice(i, 1));
    setEdited(next);
  };
  const scriptChanged = storyboard?.basedOn.script !== view.latest.script?.id;
  const ready = Boolean(!scriptChanged && assets && storyboard && assets.basedOn.storyboard === storyboard.id);
  // The preview is current only if it was built from the assets now on record.
  const previewStale = Boolean(timeline && assets && timeline.basedOn.assets !== assets.id);
  const renderStale = Boolean(render && timeline && render.basedOn.timeline !== timeline.id);
  const portrait = timeline ? timeline.data.height > timeline.data.width : false;

  return (
    <>
      <div className="card">
        <div className="row">
          <button disabled={busy || !ready} onClick={() => start("compose", { ...options, render: false })}>{timeline ? "Cập nhật bản xem trước" : "Tạo bản xem trước"}</button>
          <button disabled={busy || !ready} onClick={() => start("compose", { ...options, draft: true })}>Dựng bản nháp (nửa cỡ, nhanh)</button>
          <button className="primary" disabled={busy || !ready} onClick={() => start("compose", options)}>Dựng bản cuối</button>
          {!ready && <span className="muted">{scriptChanged ? "Hãy cập nhật phân cảnh theo kịch bản mới." : assets ? "Storyboard đã đổi: cập nhật tài nguyên trước." : "Cần tạo tài nguyên trước."}</span>}
        </div>
        <p className="small muted">Bản xem trước chạy ngay trong trình duyệt bằng đúng mã dựng phim, không cần chờ. Chỉ dựng ra file khi bản xem trước đã ổn.</p>
      </div>

      {ready && storyboard && <details className="card">
        <summary>Biên tập · {cut.length}/{all.length} cảnh{edited && " · chưa lưu"}</summary>
        <p className="muted small">Di chuyển hoặc bỏ cảnh khỏi bản dựng. Số giây là khoảng nghỉ sau lời đọc hoặc thời lượng cảnh không lời. Để trống để dùng mặc định. Bấm cập nhật bản xem trước để lưu.</p>
        {cut.map((entry, i) => {
          const beat = storyboard.data.beats.find((b) => b.id === entry.beatId)!;
          return <div className="row" key={entry.beatId} style={{ marginBottom: 8 }}>
            <strong>{entry.beatId}</strong>
            <span className="grow">{beat.text || beat.onScreenText || beat.visual.description}</span>
            <input aria-label={"Số giây " + entry.beatId} type="number" style={{ width: 86 }} disabled={busy} min={0} max={30} step={0.05} placeholder="Tự động"
              value={entry.holdSeconds ?? ""} onChange={(e) => setEdited(cut.map((item, j) => i !== j ? item : {
                beatId: item.beatId, holdSeconds: e.target.value === "" ? undefined : Number(e.target.value),
              }))} />
            <button disabled={!i || busy} onClick={() => move(i,-1)}>Lên</button>
            <button disabled={i === cut.length-1 || busy} onClick={() => move(i,1)}>Xuống</button>
            <button disabled={busy || cut.length === 1} onClick={() => setEdited(cut.filter((_, j) => i !== j))}>Bỏ cảnh</button>
          </div>;
        })}
        <button onClick={() => setEdited(null)}>Hoàn tác thay đổi</button>{" "}
        <button onClick={() => setEdited(all)}>Khôi phục toàn bộ cảnh</button>
      </details>}
      {timeline && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Xem trước <span className="muted small">v{timeline.version} · {seconds(timeline.data.durationFrames / timeline.data.fps)} · {timeline.data.clips.length} clip</span></h2>
          {previewStale && <div className="notice">Tài nguyên đã đổi sau bản xem trước này. Bấm “Cập nhật bản xem trước”.</div>}
          <Findings items={timeline.findings} />
          <div className={portrait ? "player portrait" : "player"}>
            <Player
              component={VideoComposition}
              inputProps={{ timeline: timeline.data, mediaBase: "/files" }}
              durationInFrames={Math.max(1, timeline.data.durationFrames)}
              fps={timeline.data.fps}
              compositionWidth={timeline.data.width}
              compositionHeight={timeline.data.height}
              style={{ width: "100%" }}
              controls
              acknowledgeRemotionLicense
            />
          </div>
          {timeline.data.credits.length > 0 && (
            <>
              <h3>Ghi nguồn bắt buộc (đưa vào phần mô tả video)</h3>
              <pre>{timeline.data.credits.join("\n")}</pre>
            </>
          )}
        </div>
      )}

      {render && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>
            {render.data.draft ? "Bản nháp" : "Bản dựng"} v{render.version}{" "}
            <span className="muted small">{render.data.width}×{render.data.height} · {seconds(render.data.seconds)} · {(render.data.bytes / 1e6).toFixed(1)} MB · {new Date(render.createdAt).toLocaleString("vi-VN")}</span>
          </h2>
          {renderStale && <div className="notice">Bản xem trước đã đổi sau lần dựng này.</div>}
          <Findings items={render.findings} />
          {timeline && !renderStale ? <PublishPanel key={render.id} view={view} render={render.data} timeline={timeline.data} /> :
            <video className={render.data.height > render.data.width ? "result portrait" : "result"} controls preload="metadata" src={fileUrl(render.data.path)} />}
          <p className="small muted">File: workspace/{render.data.path} · <a href={fileUrl(render.data.path)} download>Tải về</a></p>
        </div>
      )}
    </>
  );
}
