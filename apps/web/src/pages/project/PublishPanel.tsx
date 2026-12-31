import { useRef, useState } from "react";
import type { ProjectView, RenderOutput, Timeline } from "../../api.ts";
import { fileUrl } from "../../api.ts";
import { ErrorBox, Field } from "../../components/common.tsx";
import { useAction } from "../../lib/hooks.ts";

/** Local exports only. Use the rendered timeline's credits, even after later edits. */
export function PublishPanel({ view, render, timeline }: { view: ProjectView; render: RenderOutput; timeline: Timeline }) {
  const video = useRef<HTMLVideoElement>(null);
  const script = view.latest.storyboard?.basedOn.script === view.latest.script?.id ? view.latest.script?.data : undefined;
  const [title, setTitle] = useState(timeline.title);
  const [description, setDescription] = useState(script?.logline || "");
  const [tags, setTags] = useState(timeline.kit.tags.join(", "));
  const action = useAction();
  const credits = timeline.credits.length ? "\n\nGhi nguồn\n" + timeline.credits.join("\n") : "";
  const text = [title, description.trim() + credits, tags && "Thẻ\n" + tags].filter(Boolean).join("\n\n");

  const cover = () => action.run(async () => {
    const player = video.current;
    if (!player || player.readyState < 2 || player.seeking) throw new Error("Hãy chờ video tải xong khung hình.");
    player.pause();
    const canvas = document.createElement("canvas");
    canvas.width = player.videoWidth;
    canvas.height = player.videoHeight;
    canvas.getContext("2d")!.drawImage(player, 0, 0);
    const link = document.createElement("a");
    link.download = view.project.slug + "-bia.jpg";
    link.href = canvas.toDataURL("image/jpeg", 0.92);
    link.click();
  });

  return <>
    <video ref={video} className={render.height > render.width ? "result portrait" : "result"} controls preload="metadata" src={fileUrl(render.path)} />
    <details>
      <summary>Chuẩn bị xuất bản</summary>
      <p>Chọn một khung hình trong video phía trên rồi tải ảnh bìa. Nội dung được tải về máy, chưa đăng lên kênh.</p>
      <Field label="Tiêu đề"><input type="text" list="title-options" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
      <datalist id="title-options">{script?.titleOptions.map((t, i) => <option key={i} value={t} />)}</datalist>
      <Field label="Mô tả"><textarea rows={4} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
      <Field label="Thẻ, cách nhau bằng dấu phẩy"><input type="text" value={tags} onChange={(e) => setTags(e.target.value)} /></Field>
      {credits && <pre>{credits.trim()}</pre>}
      <ErrorBox message={action.error} />
      <div className="row">
        <a download={view.project.slug + ".txt"} href={"data:text/plain;charset=utf-8," + encodeURIComponent(text)}>Tải nội dung và ghi nguồn</a>
        <button onClick={cover}>Tải ảnh bìa</button>
      </div>
    </details>
  </>;
}
