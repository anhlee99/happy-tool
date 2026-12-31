import { useEffect, useState } from "react";
import { ASPECTS, defaultStyleKit, FONTS, type StyleKit } from "@studio/core/domain";
import { api, fileUrl, type Channel, type Status } from "../api.ts";
import { ErrorBox, Field } from "../components/common.tsx";
import { useAction, useLoad } from "../lib/hooks.ts";

const PALETTE_LABELS: Record<keyof StyleKit["palette"], string> = { background: "Nền", surface: "Nền phụ", primary: "Màu chính", accent: "Màu nhấn", text: "Chữ", muted: "Chữ phụ" };

const labels: Record<string, string> = { sherpa: "Piper · local", edge: "Microsoft Edge", vbee: "VBee API", vieneu: "VieNeu · local" };

function Take({ blob, label }: { blob: Blob; label: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const src = URL.createObjectURL(blob);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [blob]);
  return <div className="row"><span className="small">{label}</span>{url && <audio controls src={url} aria-label={label} />}</div>;
}

function VoicePreview({ provider, voice, speed, unavailable }: { provider: string; voice: string; speed: number; unavailable?: string }) {
  const [text, setText] = useState("Sáng nay, tôi mở cửa sổ và nghe tiếng chim hót bên vườn. Bạn thích giọng đọc nào hơn?");
  const [takes, setTakes] = useState<Record<string, { blob: Blob; label: string }>>({});
  const action = useAction();
  const preview = () => action.run(async () => {
    const response = await fetch("/api/tts/preview", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider, voice, speed, text }),
    });
    if (!response.ok) throw new Error((await response.json()).error || "Không thể tạo mẫu giọng.");
    const blob = await response.blob();
    const label = [labels[provider] || provider, voice, speed + "×"].filter(Boolean).join(" · ");
    setTakes((current) => ({ ...current, [provider]: { blob, label } }));
  });
  return <>
    <Field label="Câu nghe thử · tối đa 300 ký tự">
      <textarea rows={2} maxLength={300} disabled={action.busy} value={text}
        onChange={(event) => { setText(event.target.value); setTakes({}); }} />
    </Field>
    {unavailable && <p className="small">{unavailable}</p>}
    <div className="row">
      <button disabled={!provider || !!unavailable || action.busy || !text.trim()} onClick={preview}>
        {action.busy ? "Đang tạo mẫu…" : provider === "vbee" ? "Nghe thử VBee (tính phí API)" : "Nghe thử"}
      </button>
      <span className="small muted">Đổi công cụ để so sánh. Bấm Lưu kênh để áp dụng.</span>
    </div>
    <ErrorBox message={action.error} />
    {Object.entries(takes).map(([id, take]) => <Take key={id} {...take} />)}
  </>;
}

function KitEditor({ channel, status, onSaved }: { channel: Channel; status: Status | null; onSaved: () => void }) {
  const [name, setName] = useState(channel.name);
  const [platform, setPlatform] = useState(channel.platform);
  const [kit, setKit] = useState<StyleKit>(channel.kit);
  const provider = kit.voice.provider || status?.tts.default || "";
  const info = status?.tts.details?.[provider];
  const [saved, setSaved] = useState(false);
  const action = useAction();
  useEffect(() => {
    setName(channel.name);
    setPlatform(channel.platform);
    setKit(channel.kit);
  }, [channel]);

  const set = <K extends keyof StyleKit>(key: K, value: StyleKit[K]) => {
    setSaved(false);
    setKit((current) => ({ ...current, [key]: value }));
  };
  const save = () => action.run(async () => {
    await api.updateChannel(channel.id, { name, platform, kit });
    setSaved(true);
    onSaved();
  });

  return (
    <div className="card">
      <div className="grid3">
        <Field label="Tên kênh"><input type="text" value={name} onChange={(event) => setName(event.target.value)} /></Field>
        <Field label="Nền tảng">
          <select value={platform} onChange={(event) => setPlatform(event.target.value)}>
            {["youtube", "facebook", "tiktok", "khác"].map((item) => <option key={item}>{item}</option>)}
          </select>
        </Field>
        <Field label="Khung hình">
          <select value={kit.aspect} onChange={(event) => set("aspect", event.target.value as StyleKit["aspect"])}>
            {ASPECTS.map((item) => <option key={item} value={item}>{item}{item === "16:9" ? " (ngang)" : item === "9:16" ? " (dọc, Shorts/Reels)" : " (vuông)"}</option>)}
          </select>
        </Field>
      </div>

      <h3>Cách viết</h3>
      <Field label="Quy tắc viết của kênh: vai người nói, xưng hô, tông giọng, điều cấm. Áp dụng cho mọi kịch bản.">
        <textarea rows={4} value={kit.writingRules} onChange={(event) => set("writingRules", event.target.value)} placeholder="Ví dụ: Xưng 'mình', gọi người xem là 'bạn'. Câu ngắn. Không dùng từ lóng. Luôn kết bằng một câu hỏi cho người xem." />
      </Field>
      <div className="grid2">
        <Field label="Câu mở đầu bắt buộc (tùy chọn)"><input type="text" value={kit.intro} onChange={(event) => set("intro", event.target.value)} /></Field>
        <Field label="Câu kết bắt buộc (tùy chọn)"><input type="text" value={kit.outro} onChange={(event) => set("outro", event.target.value)} /></Field>
      </div>

      <h3>Hình ảnh</h3>
      <Field label="Bài học đã chọn cho kênh · mỗi dòng một quy tắc viết">
        <textarea rows={3} value={kit.lessons.join("\n")} onChange={(event) => set("lessons", event.target.value.split("\n"))} />
      </Field>
      <Field label="Thẻ mặc định khi xuất bản · phân cách bằng dấu phẩy">
        <input type="text" value={kit.tags.join(",")} onChange={(event) => set("tags", event.target.value.split(","))} />
      </Field>
      <Field label="Ảnh mẫu của kênh · tối đa 8 ảnh JPEG hoặc PNG, mỗi ảnh tối đa 20 MB. Lưu kênh để áp dụng.">
        <input type="file" accept="image/png,image/jpeg" disabled={action.busy || kit.referenceImages.length >= 8} onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void action.run(async () => {
            const result = await api.reference(channel.id, file);
            set("referenceImages", [...kit.referenceImages, result.path]);
          });
        }} />
      </Field>
      <div className="row">{kit.referenceImages.map((image, i) => <div key={image}>
        <img width={100} alt={`Ảnh mẫu ${i+1}`} src={fileUrl(image)} />
        <button disabled={action.busy} onClick={() => set("referenceImages", kit.referenceImages.filter((ref) => ref !== image))}>Bỏ ảnh</button>
      </div>)}</div>
      <Field label="Phong cách hình: áp dụng cho mọi beat khi phân cảnh và khi tạo hình">
        <textarea rows={3} value={kit.visualRules} onChange={(event) => set("visualRules", event.target.value)} placeholder="Ví dụ: Cảnh thật, ánh sáng tự nhiên, tông ấm. Không có chữ trong khung hình. Ưu tiên cận cảnh bàn tay và đồ vật." />
      </Field>
      <Field label="Từ khóa tiếng Anh thêm vào mọi lượt tìm footage (để footage đồng tông)">
        <input type="text" value={kit.searchKeywords} onChange={(event) => set("searchKeywords", event.target.value)} placeholder="cinematic warm" />
      </Field>
      <div className="row">
        {(Object.keys(PALETTE_LABELS) as Array<keyof StyleKit["palette"]>).map((key) => (
          <label key={key} className="row small muted" style={{ gap: 6 }}>
            <input type="color" value={kit.palette[key]} onChange={(event) => set("palette", { ...kit.palette, [key]: event.target.value })} />
            {PALETTE_LABELS[key]}
          </label>
        ))}
      </div>
      <div className="grid3" style={{ marginTop: 10 }}>
        <Field label="Phông tiêu đề">
          <select value={kit.fonts.heading} onChange={(event) => set("fonts", { ...kit.fonts, heading: event.target.value as StyleKit["fonts"]["heading"] })}>
            {FONTS.map((font) => <option key={font}>{font}</option>)}
          </select>
        </Field>
        <Field label="Phông phụ đề">
          <select value={kit.fonts.body} onChange={(event) => set("fonts", { ...kit.fonts, body: event.target.value as StyleKit["fonts"]["body"] })}>
            {FONTS.map((font) => <option key={font}>{font}</option>)}
          </select>
        </Field>
        <Field label="Nền cho thẻ chữ">
          <select value={kit.motion.backdrop} onChange={(event) => set("motion", { ...kit.motion, backdrop: event.target.value as StyleKit["motion"]["backdrop"] })}>
            <option value="gradient">Chuyển màu</option><option value="orbs">Đốm sáng</option><option value="grid">Lưới</option><option value="plain">Trơn</option>
          </select>
        </Field>
        <Field label="Chuyển cảnh mặc định">
          <select value={kit.motion.transition} onChange={(event) => set("motion", { ...kit.motion, transition: event.target.value as StyleKit["motion"]["transition"] })}>
            <option value="fade">Mờ dần</option><option value="cut">Cắt thẳng</option><option value="slide">Trượt</option><option value="zoom">Phóng</option>
          </select>
        </Field>
        <Field label="Phụ đề">
          <select value={kit.captions.enabled ? kit.captions.position : "off"} onChange={(event) => set("captions", event.target.value === "off" ? { ...kit.captions, enabled: false } : { ...kit.captions, enabled: true, position: event.target.value as StyleKit["captions"]["position"] })}>
            <option value="bottom">Dưới</option><option value="center">Giữa</option><option value="top">Trên</option><option value="off">Tắt</option>
          </select>
        </Field>
        <Field label="Chuyển động chậm trên ảnh">
          <select value={kit.motion.kenBurns ? "on" : "off"} onChange={(event) => set("motion", { ...kit.motion, kenBurns: event.target.value === "on" })}>
            <option value="on">Bật</option><option value="off">Tắt</option>
          </select>
        </Field>
      </div>

      <h3>Giọng đọc và nhạc</h3>
      <div className="grid3">
        <Field label="Công cụ giọng đọc">
          <select value={kit.voice.provider} onChange={(event) => set("voice", { ...kit.voice, provider: event.target.value, voice: "" })}>
            <option value="">Mặc định ({labels[status?.tts.default || ""] || status?.tts.default})</option>
            {status?.tts.providers.map((id) => <option key={id} value={id}>{labels[id] || id}</option>)}
          </select>
        </Field>
        <Field label={provider === "vbee" ? "Mã giọng VBee (voiceCode)" : "Tên giọng (để trống dùng mặc định)"}>
          {info?.voices?.length ? (
            <select value={kit.voice.voice} onChange={(event) => set("voice", { ...kit.voice, voice: event.target.value })}>
              <option value="">Mặc định ({info.defaultVoice})</option>
              {kit.voice.voice && !info.voices.includes(kit.voice.voice) && <option disabled>{kit.voice.voice}</option>}
              {info.voices.map((name) => <option key={name}>{name}</option>)}
            </select>
          ) : <input type="text" value={kit.voice.voice} onChange={(event) => set("voice", { ...kit.voice, voice: event.target.value })} placeholder={info?.defaultVoice || "0"} />}
        </Field>
        <Field label="Tốc độ đọc"><input type="number" step={0.05} min={0.5} max={provider === "vbee" ? 1.9 : 2} value={kit.voice.speed} onChange={(event) => set("voice", { ...kit.voice, speed: Number(event.target.value) })} /></Field>
      </div>
      {provider === "vbee" && <p className="small">VBee nhận văn bản qua mạng và tính phí theo tài khoản. Mỗi cảnh tối đa 300 ký tự, tốc độ tối đa 1,9×.</p>}
      {kit.characters.some((item) => item.voice) && <p className="small muted">Giọng riêng của nhân vật được ưu tiên khi dựng. Kiểm tra lại tên giọng nếu đổi công cụ.</p>}
      <VoicePreview provider={provider} voice={kit.voice.voice || info?.defaultVoice || ""} speed={kit.voice.speed} unavailable={info?.unavailable} />
      {kit.voice.measured.wordsPerMinute > 0 && <p className="small muted">Tốc độ đo được từ giọng của kênh: {kit.voice.measured.wordsPerMinute} từ/phút. Kịch bản mới được canh độ dài theo số này.</p>}
      <div className="grid2">
        <Field label="Nhạc nền: đường dẫn trong workspace (tùy chọn)"><input type="text" value={kit.music.path} onChange={(event) => set("music", { ...kit.music, path: event.target.value })} placeholder={`${channel.slug}/_assets/nhac-nen.mp3`} /></Field>
        <Field label="Âm lượng nhạc (0–1)"><input type="number" step={0.01} min={0} max={1} value={kit.music.volume} onChange={(event) => set("music", { ...kit.music, volume: Number(event.target.value) })} /></Field>
      </div>

      <h3>Nhân vật</h3>
      {kit.characters.map((character, index) => {
        const update = (patch: Partial<StyleKit["characters"][number]>) => set("characters", kit.characters.map((item, at) => (at === index ? { ...item, ...patch } : item)));
        return (
          <div className="row top" key={index} style={{ marginBottom: 8 }}>
            <input type="text" style={{ width: 130 }} placeholder="Tên" value={character.name} onChange={(event) => update({ name: event.target.value })} />
            <input type="text" className="grow" placeholder="Là ai, nói năng thế nào" value={character.description} onChange={(event) => update({ description: event.target.value })} />
            <input type="text" className="grow" placeholder="Ngoại hình (dùng cho prompt tạo hình)" value={character.look} onChange={(event) => update({ look: event.target.value })} />
            <input type="text" style={{ width: 170 }} placeholder="Giọng riêng" value={character.voice} onChange={(event) => update({ voice: event.target.value })} />
            <button className="danger" onClick={() => set("characters", kit.characters.filter((_, at) => at !== index))}>Xóa</button>
          </div>
        );
      })}
      <button onClick={() => set("characters", [...kit.characters, { name: `Nhân vật ${kit.characters.length + 1}`, description: "", look: "", voice: "" }])}>Thêm nhân vật</button>

      <ErrorBox message={action.error} />
      <div className="row" style={{ marginTop: 14 }}>
        <button className="primary" disabled={action.busy || !name.trim()} onClick={save}>Lưu kênh</button>
        {saved && <span className="muted">Đã lưu.</span>}
        <span className="muted small right">Thư mục: workspace/{channel.slug}/</span>
      </div>
    </div>
  );
}

export function ChannelsPage({ selected, status }: { selected?: string; status: Status | null }) {
  const channels = useLoad(api.channels, []);
  const action = useAction();
  const [name, setName] = useState("");
  const current = channels.data?.find((channel) => channel.id === selected) ?? channels.data?.[0];

  const create = () => action.run(async () => {
    const channel = await api.createChannel({ name, platform: "youtube", kit: defaultStyleKit() });
    setName("");
    await channels.reload();
    window.location.hash = `#/channels/${channel.id}`;
  });

  return (
    <>
      <h1>Kênh</h1>
      <p className="muted">Kênh giữ mọi thứ phải giống nhau giữa các video: cách viết, màu, phông, giọng đọc, nhân vật. Kịch bản, phân cảnh và bản dựng đều đọc từ đây.</p>
      <ErrorBox message={channels.error || action.error} />
      <div className="row" style={{ marginBottom: 14 }}>
        {channels.data?.map((channel) => (
          <a key={channel.id} href={`#/channels/${channel.id}`} className="pill" style={current?.id === channel.id ? { color: "var(--accent)", borderColor: "var(--accent)" } : undefined}>{channel.name}</a>
        ))}
        <input type="text" style={{ width: 200 }} placeholder="Tên kênh mới" value={name} onChange={(event) => setName(event.target.value)} />
        <button disabled={action.busy || !name.trim()} onClick={create}>Tạo kênh</button>
      </div>
      {current && <KitEditor key={current.id} channel={current} status={status} onSaved={channels.reload} />}
    </>
  );
}
