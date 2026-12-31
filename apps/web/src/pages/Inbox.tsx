import { useState } from "react";
import { api, fileUrl, type InboxItem } from "../api.ts";
import { ErrorBox } from "../components/common.tsx";
import { useAction, usePoll } from "../lib/hooks.ts";

function FieldImage({ onFile }: { onFile: (file: File | null) => void }) {
  return <label>Chép prompt và đính kèm ảnh mẫu vào công cụ tạo ảnh. Chọn kết quả JPEG hoặc PNG, tối đa 20 MB.
    <input type="file" accept="image/jpeg,image/png" onChange={(event) => onFile(event.target.files?.[0] ?? null)} />
  </label>;
}

function Request({ item }: { item: InboxItem }) {
  const [file, setFile] = useState<File | null>(null);
  const image = item.output === "image";
  const [answer, setAnswer] = useState("");
  const [copied, setCopied] = useState(false);
  const [sent, setSent] = useState(false);
  const action = useAction();
  // The comment markers are bookkeeping for the file form of the request, not part of the prompt.
  const prompt = item.prompt.replace(/\[image: [^\n]+\]/g, "").replace(/<!--[^>]*-->\n?/g, (marker) => (/=====/.test(marker) ? `\n${marker.replace(/<!--\s*=+\s*|\s*=+\s*-->\n?/g, "").trim()}:\n` : "")).trim();

  if (sent) return <div className="card muted">Đã gửi câu trả lời cho {item.purpose}.</div>;
  return (
    <div className="card">
      <div className="row">
        <strong>{item.purpose}</strong>
        <span className="muted small">{new Date(item.createdAt).toLocaleTimeString("vi-VN")} · {prompt.length.toLocaleString("vi-VN")} ký tự</span>
        <button className="right" onClick={() => navigator.clipboard.writeText(prompt).then(() => setCopied(true))}>{copied ? "Đã chép" : "Chép prompt"}</button>
      </div>
      <pre>{prompt}</pre>
      {item.images.length > 0 && <p className="small muted">Kèm {item.images.length} ảnh: đính kèm chúng vào cuộc trò chuyện nếu model của bạn đọc được ảnh.</p>}
      {item.images.map((image) => <a key={image} href={fileUrl(image)} target="_blank" rel="noreferrer">
        <img width={160} src={fileUrl(image)} alt="Khung hình tham chiếu" />
      </a>)}
      {image ? <FieldImage onFile={setFile} /> : <textarea className="code" rows={8} placeholder="Dán câu trả lời của model vào đây (JSON)" value={answer} onChange={(event) => setAnswer(event.target.value)} />}
      <ErrorBox message={action.error} />
      <div className="row" style={{ marginTop: 8 }}>
        <button className="primary" disabled={action.busy || (image ? !file : !answer.trim())} onClick={() => action.run(() => image ? api.answerImage(item.id, file!) : api.answer(item.id, answer)).then((ok) => ok && setSent(true))}>{image ? "Gửi ảnh" : "Gửi câu trả lời"}</button>
      </div>
    </div>
  );
}

export function InboxPage() {
  const items = usePoll(api.inbox, 2000);
  return (
    <>
      <h1>Hộp thư LLM</h1>
      <p className="muted">
        Khi LLM ở chế độ <code>manual</code>, mỗi lần chương trình cần model, yêu cầu sẽ chờ ở đây. Chép prompt sang ứng dụng chat bạn thích, rồi dán câu trả lời.
        Chương trình tự kiểm tra câu trả lời và sẽ gửi yêu cầu sửa nếu còn lỗi. Các file tương ứng nằm trong <code>workspace/.inbox</code>.
      </p>
      {items && !items.length && <div className="card muted">Không có yêu cầu nào đang chờ.</div>}
      {items?.map((item) => <Request key={item.id} item={item} />)}
    </>
  );
}
