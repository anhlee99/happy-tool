"use strict";
const $ = (id) => document.getElementById(id);
const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
const pretty = (v) => esc(JSON.stringify(v, null, 2));
const names = {
  researcher: "Tìm tài liệu",
  analyst: "Phân tích nguồn",
  strategist: "Đề xuất góc kể",
  outliner: "Lập dàn ý",
  article_writer: "Viết bài",
  script_writer: "Viết lời thoại",
  reviewer: "Kiểm tra lời thoại",
  scene_planner: "Lập storyboard",
};
const stages = {
  angle: "Chọn góc kể",
  script: "Duyệt lời thoại",
  source: "Bổ sung nguồn",
  retry: "Cần thử lại",
  route: "Lỗi điều phối",
  queued: "Đang xếp hàng",
  running: "Đang xử lý",
  succeeded: "Hoàn tất",
  failed: "Gặp lỗi",
};
const tabs = {
  angle: "Góc kể",
  article: "Bài viết",
  script: "Lời thoại",
  storyboard: "Storyboard",
  sources: "Nguồn",
};
const kinds = { note: "Văn bản", blog: "Blog", paper: "PDF", youtube: "YouTube" };
const topic = "Lịch sử ngày lễ Giáng sinh";
const wid = new URLSearchParams(location.search).get("workflow");
const base = "/v1/workflows/" + encodeURIComponent(wid);
let w,
  selected,
  stream,
  mode,
  draft,
  busy = false,
  toastTimer;
const head = (kind) => w.artifacts.find((a) => a.kind === kind);
const date = (s) =>
  new Date(s).toLocaleString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
const button = (action, label, value = "", style = "soft") =>
  `<button type="button" class="${style}" data-action="${action}" data-value="${esc(value)}">${label}</button>`;
const link = (uri) =>
  uri && /^https?:\/\//i.test(uri)
    ? `<a target="_blank" rel="noopener noreferrer" class="tag" href="${esc(uri)}">Mở nguồn ↗</a>`
    : "";
const ref = (a, id) => button("evidence", "Dẫn chứng ↗", a.latest_id + "/" + id, "link");
function toast(message) {
  clearTimeout(toastTimer);
  $("toast").textContent = message;
  $("toast").hidden = false;
  toastTimer = setTimeout(() => ($("toast").hidden = true), 5500);
}
async function api(path, data, key) {
  const res = await fetch(
    path,
    data === undefined
      ? {}
      : {
          method: "POST",
          body: JSON.stringify(data),
          headers: { "Content-Type": "application/json", ...(key ? { "Idempotency-Key": key } : {}) },
        },
  );
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Error(json.detail || "Lỗi kết nối đến máy chủ.");
  return json;
}
function dialog(title, html) {
  $("dialogTitle").textContent = title;
  $("detail").innerHTML = html;
  if (!$("dialog").open) $("dialog").showModal();
}
function badge(value) {
  $("mode").textContent = value === "mock" ? "Mock · Dữ liệu mẫu" : "Live · AI thật";
  $("mode").classList.toggle("ready", value === "live");
}
function sourcesForm() {
  return `<div class="tabs">${Object.entries(kinds)
    .map(([k, v]) => button("kind", v, k, k === "note" ? "active" : ""))
    .join("")}</div>
    <div id="sourceForm" data-kind="note">${fields("note")}</div>`;
}
function fields(kind) {
  let html = "";
  if (kind !== "note") html += `<input type="url" aria-label="URL" id="url" placeholder="https://…">`;
  if (kind === "paper")
    html +=
      '<label class="space" for="file">Hoặc tải PDF có lớp chữ, tối đa 5 MB</label><input id="file" type="file" accept="application/pdf">';
  if (kind === "note" || kind === "youtube")
    html += `<textarea id="content" aria-label="Tài liệu" rows="4" maxlength="100000" placeholder="${kind === "note" ? "Dán tài liệu vào đây hoặc để trống để bắt đầu từ chủ đề…" : "Dán transcript, mỗi dòng bắt đầu bằng [00:12]…"}"></textarea>`;
  return html;
}
async function getSource() {
  const kind = $("sourceForm").dataset.kind;
  const content = $("content")?.value.trim() || "",
    url = $("url")?.value.trim() || "";
  const file = $("file")?.files[0];
  if (!content && !url && !file) return [];
  const item = {
    kind,
    content,
    url,
    title: file?.name || (url ? new URL(url).hostname : "Tài liệu đã nhập"),
  };
  if (file) {
    if (file.size > 5000000) throw Error("PDF vượt 5 MB.");
    item.pdf_base64 = await new Promise((resolve, reject) => {
      const f = new FileReader();
      f.onload = () => resolve(f.result.split(",")[1]);
      f.onerror = reject;
      f.readAsDataURL(file);
    });
  }
  return [item];
}
function historyHtml(list) {
  return (
    list
      .map(
        (x) =>
          `<a class="historyItem" href="?workflow=${x.id}"><strong>${esc(x.topic)}</strong><small>${date(x.created_at)} · ${stages[x.waiting_for || x.status]}</small></a>`,
      )
      .join("") || '<p class="muted">Các dự án sẽ xuất hiện ở đây.</p>'
  );
}
async function home() {
  $("app").innerHTML =
    `<h1>Tạo dự án mới</h1><p class="muted">Từ một chủ đề hoặc tài liệu, biên tập bài viết và kịch bản video ngắn.</p>
    <div class="grid"><section class="card">
    <label for="topic">Chủ đề</label><input id="topic" maxlength="500" placeholder="Bạn muốn kể câu chuyện gì?">
    <div class="cols"><div><label for="audience">Khán giả</label><input id="audience" value="Người xem phổ thông"></div>
    <div><label for="seconds">Thời lượng</label><select id="seconds"><option>30 giây</option><option selected>45 giây</option><option>60 giây</option><option>90 giây</option></select></div></div>
    <hr><h3>Tài liệu nguồn <small>· Không bắt buộc</small></h3>${sourcesForm()}
    ${button("start", "Bắt đầu biên tập　→", "", "primary wide")}</section>
    <div><section class="card cover"><svg viewBox="0 0 460 211" aria-hidden="true"><image width="460" height="211" href="/static/cover.svg"/></svg>
    <article><div class="eyebrow">Dự án mẫu · 45 giây</div><h2>${topic}</h2>
    <p>Khám phá 4 nguồn, chọn 1 trong 3 góc kể và sửa một câu trước khi duyệt storyboard.</p>
    ${button("example", mode === "mock" ? "Chạy thử dự án mẫu　→" : "Điền chủ đề mẫu")}</article></section>
    <section class="card recent"><div class="flex"><h3>Gần đây</h3>${button("history", "Xem tất cả", "", "link right")}</div><div id="recent"></div></section></div></div>`;
  $("recent").innerHTML = historyHtml((await api("/v1/workflows")).slice(0, 3));
}
async function start(example) {
  const title = example ? topic : $("topic").value.trim();
  if (!title) {
    $("topic").focus();
    throw Error("Hãy nhập chủ đề.");
  }
  const sources = example ? [] : await getSource();
  const project = await api("/v1/projects", { title });
  const job = await api(
    "/v1/projects/" + project.id + "/workflows",
    {
      topic: title,
      sources,
      target_seconds: example ? 45 : parseInt($("seconds").value),
      audience: example ? "Người xem phổ thông" : $("audience").value,
    },
    crypto.randomUUID(),
  );
  location.assign("?workflow=" + job.workflow_id);
}
function anglePanel() {
  const result = w.runs.findLast((r) => r.agent_key === "strategist" && r.output)?.output;
  return (
    `<h2>Chọn góc kể</h2><p class="muted">Góc bạn duyệt sẽ được dùng cho cả bài viết và lời thoại.</p>` +
    w.artifacts
      .filter((a) => a.kind === "angle")
      .map(
        (a, i) => `<article class="angle ${a.approved_id ? "chosen" : ""}">
    <div class="flex"><span class="circle">${esc(a.title)}</span><strong>${esc(a.payload.question)}</strong></div>
    <p class="muted">${esc(result?.reasons[i])}</p>
    <div class="flex">${ref(a, "question")}${a.approved_id ? '<span class="tag right">Đã chọn</span>' : w.waiting_for === "angle" ? button("angle", "Chọn góc " + esc(a.title), a.latest_id, "primary right") : ""}</div>
    </article>`,
      )
      .join("")
  );
}
function scriptPanel() {
  const a = head("script"),
    review = head("review");
  const editing = w.waiting_for === "script" || w.status === "succeeded";
  return `<div class="flex"><h2>Lời thoại · v${a.latest_no}</h2>${button("versions", "Lịch sử sửa", a.artifact_id, "link right")}</div>
    ${review ? `<div class="notice"><strong>Nhận xét về v1 · ${esc(review.payload.verdict)}</strong>${review.payload.issues.map((i) => `<div>${esc(i.line_id)}　${esc(i.message)}</div>`).join("")}</div>` : ""}
    ${a.payload.lines
      .map(
        (l, i) => `<div class="line"><div class="flex"><strong>${esc(l.id)}</strong>${ref(a, l.id)}</div>
      ${editing ? `<textarea data-line="${i}" aria-label="${esc(l.id)}" rows="3">${esc(draft?.[i] ?? l.text)}</textarea>` : `<p>${esc(l.text)}</p>`}</div>`,
      )
      .join("")}
    ${a.approved_no ? `<p class="muted space">Storyboard dùng v${a.approved_no} đã duyệt. Bản sửa mới chỉ lưu vào lịch sử.</p>` : ""}
    ${editing ? `<div class="flex space">${button("save", "Lưu bản v" + (a.latest_no + 1))}${a.approved_no ? "" : button("script", "Duyệt v" + a.latest_no + "　→", a.latest_id, "primary right")}</div>` : ""}`;
}
function panel() {
  if (w.waiting_for === "source" && selected === "add") {
    const event = w.events.findLast((e) => e.event_type === "source.required");
    return `<h2>Bổ sung tài liệu</h2><div class="notice">${esc(event?.payload.questions.join(" "))}</div>${sourcesForm()}${button("add", "Phân tích lại", "", "primary wide")}`;
  }
  if (selected === "angle" && head("angle")) return anglePanel();
  if (selected === "script" && head("script")) return scriptPanel();
  if (selected === "article" && head("article")) {
    const a = head("article");
    return (
      `<h2>${esc(a.title)}</h2>` +
      a.payload.paragraphs.map((p) => `<p class="story">${esc(p.text)} ${ref(a, p.id)}</p>`).join("")
    );
  }
  if (selected === "storyboard" && head("storyboard")) {
    const a = head("storyboard"),
      s = w.approved_script;
    return (
      `<h2>Storyboard · ${w.brief_snapshot.target_seconds} giây</h2><small>Từ lời thoại đã duyệt v${s.version_no}</small>` +
      a.payload.scenes
        .map(
          (
            scene,
            i,
          ) => `<div class="scene"><div class="flex"><strong>Cảnh ${i + 1}</strong><span class="tag">${scene.seconds.toFixed(1)} s</span>${ref(a, scene.id)}</div>
        <p>${esc(scene.visual)}</p><div class="narration">${esc(
          s.payload.lines
            .filter((l) => scene.line_ids.includes(l.id))
            .map((l) => l.text)
            .join(" "),
        )}</div></div>`,
        )
        .join("")
    );
  }
  if (selected === "sources") {
    return (
      `<h2>Tài liệu · ${w.segments.length} đoạn</h2>` +
      w.segments
        .map(
          (s) =>
            `<article class="source"><div class="flex"><strong>${esc(s.title)}</strong>${link(s.uri)}</div><p>${esc(s.body)}</p><small>${esc(Object.values(s.locator).join(" · "))}</small></article>`,
        )
        .join("")
    );
  }
  return `<h2>Đang xử lý…</h2><p class="muted">Bạn có thể đóng trang và quay lại từ Lịch sử.</p>`;
}
function render() {
  const activeTabs = Object.entries(tabs).filter(([k]) =>
    k === "sources" ? w.segments.length : head(k),
  );
  if (w.waiting_for === "source") activeTabs.unshift(["add", "Bổ sung"]);
  const runs = w.runs
    .map(
      (
        r,
      ) => `<button class="run" data-action="run" data-value="${r.id}"><span class="circle ${r.status}">${r.status === "succeeded" ? "✓" : r.status === "failed" ? "!" : "·"}</span>
    <span>${esc(names[r.agent_key])}<small>Prompt v${r.prompt_version} · ${stages[r.status]} · Lượt ${r.attempt}</small></span><span class="arrow">›</span></button>`,
    )
    .join("");
  const state = stages[w.waiting_for || w.status];
  $("app").innerHTML =
    `<div class="flex"><span class="eyebrow">Không gian biên tập</span><a class="right tag" href="/studio">＋ Dự án mới</a></div>
    <h1>${esc(w.brief_snapshot.topic)}</h1>
    <div class="flex"><span class="pill ${w.status === "succeeded" ? "ready" : ""}">${state}</span><span class="muted">${esc(w.brief_snapshot.audience)} · ${w.brief_snapshot.target_seconds} giây</span></div>
    ${w.waiting_for === "route" ? button("redeliver", "Gửi lại sự kiện") : ""}
    ${w.waiting_for === "retry" ? '<div class="notice">Mở bước lỗi ở cột tiến độ để thử lại.</div>' : ""}
    <div class="grid work"><section class="card">
    ${activeTabs.length ? `<div class="tabs">${activeTabs.map(([k, v]) => button("tab", v, k, selected === k ? "active" : "")).join("")}</div>` : ""}
    ${panel()}</section>
    <aside class="card"><h3>Tiến độ</h3><small>Chọn một bước để xem hoặc chạy lại.</small>${runs}
    <details><summary>Nhật ký sự kiện (${w.seq})</summary>${w.events.map((e) => `<div class="log">${e.seq} · ${esc(e.event_type)}</div>`).join("")}</details></aside></div>`;
}
async function refresh() {
  const current = await api(base);
  if (w && current.seq < w.seq) return;
  if (w?.waiting_for !== current.waiting_for || w?.status !== current.status) {
    selected =
      current.waiting_for === "source"
        ? "add"
        : current.waiting_for || (current.status === "succeeded" ? "storyboard" : null);
  }
  if (!selected)
    selected = current.artifacts.some((a) => a.kind === "article")
      ? "article"
      : current.segments.length
        ? "sources"
        : null;
  w = current;
  badge(w.mode);
  render();
  if (w.status === "succeeded") stream?.close();
}
function compare(a, b) {
  const parts = (x) => JSON.stringify(x, null, 2).split("\n");
  const left = parts(a),
    right = parts(b);
  return (
    '<div class="compare">' +
    [left, right]
      .map(
        (lines, i) =>
          `<div><pre>${lines.map((line, k) => (line === (i ? left : right)[k] ? esc(line) : `<span class="changed">${esc(line)}</span>`)).join("\n")}</pre></div>`,
      )
      .join("") +
    "</div>"
  );
}
function metrics(r) {
  return `<div><strong>${esc(r.model_name)} · prompt v${r.prompt_version}</strong><br><small>${r.input_tokens ?? "?"} vào / ${r.output_tokens ?? "?"} ra · ${r.cost_usd == null ? "Chưa rõ chi phí" : "$" + r.cost_usd} · ${Math.round(r.elapsed_ms || 0)} ms</small></div>`;
}
async function runDetail(id) {
  const r = await api("/v1/agent-runs/" + id);
  dialog(
    names[r.agent_key],
    `${metrics(w.runs.find((x) => x.id === id))}
    <div class="flex space">${r.status === "succeeded" ? button("latest", "Thử prompt hiện tại", id, "primary") + button("original", "Thử prompt gốc", id) : ""}
    ${r.status === "failed" && w.waiting_for === "retry" ? button("retry", "Thử lại bước lỗi", id) : ""}</div>
    <p>${esc(r.error_detail)}</p><details><summary>Đầu vào đã chốt</summary><pre>${pretty(r.inputs)}</pre></details>
    <details><summary>Prompt v${r.prompt_version}</summary><pre>${esc(r.prompt_text)}</pre></details>
    <details open><summary>Đầu ra</summary><pre>${pretty(r.output)}</pre></details>`,
  );
}
async function replay(prompt, id) {
  const old = w.runs.find((r) => r.id === id);
  const job = await api("/v1/agent-runs/" + id + "/replay", { prompt });
  dialog("Chạy thử độc lập", "Không thay đổi bản đã duyệt. Đang chờ kết quả…");
  for (let i = 0; i < 360 && $("dialog").open; i++) {
    await new Promise((resolve) => setTimeout(resolve, 750));
    const trial = await api(job.status_url);
    if (trial.waiting_for) throw Error(trial.runs.at(-1)?.error_detail || "Lỗi điều phối");
    if (trial.status === "succeeded") {
      const r = trial.runs.at(-1);
      dialog(
        "Bản gốc và lượt chạy thử",
        `<div class="compare">${metrics(old)}${metrics(r)}</div>${compare(old.output, r.output)}`,
      );
      return;
    }
  }
}
async function act(b) {
  const { action, value } = b.dataset;
  switch (action) {
    case "start":
      return start(false);
    case "example":
      if (mode === "mock") return start(true);
      $("topic").value = topic;
      return;
    case "history":
      return dialog("Lịch sử dự án", historyHtml(await api("/v1/workflows")));
    case "tab":
      selected = value;
      render();
      return;
    case "kind":
      b.parentElement.querySelectorAll("button").forEach((x) => x.classList.toggle("active", x === b));
      $("sourceForm").dataset.kind = value;
      $("sourceForm").innerHTML = fields(value);
      return;
    case "evidence": {
      const [id, k] = value.split(/\/(.*)/);
      const refs = await api("/v1/versions/" + id + "/evidence?block_key=" + encodeURIComponent(k));
      return dialog(
        "Dẫn chứng · " + k,
        refs
          .map(
            (
              x,
            ) => `<article class="source"><strong>${esc(x.statement)}</strong><p class="muted">${esc(x.scope_note)}</p>
        <p>${esc(x.body)}</p><small>${esc(x.source_title)} · ${esc(Object.values(x.locator || {}).join(" · "))} · ${esc(x.stance)}</small> ${link(x.uri)}</article>`,
          )
          .join("") || "Đoạn dẫn này không gắn nhận định.",
      );
    }
    case "save": {
      const a = head("script");
      if (!draft) throw Error("Hãy sửa ít nhất một câu.");
      const lines = a.payload.lines.map((l, i) => ({ id: l.id, text: draft[i] ?? l.text }));
      await api("/v1/artifacts/" + a.artifact_id + "/versions", {
        parent_no: a.latest_no,
        payload: { lines },
      });
      draft = null;
      toast("Đã lưu phiên bản mới.");
      selected = "script";
      break;
    }
    case "angle":
    case "script":
      if (draft) throw Error("Hãy lưu phần đã sửa trước khi duyệt.");
      await api(
        base + "/approve-" + action,
        { expected_seq: w.seq, version_id: value },
        crypto.randomUUID(),
      );
      break;
    case "versions": {
      const vs = await api("/v1/artifacts/" + value + "/versions");
      return dialog(
        "Lịch sử lời thoại",
        vs.length === 1
          ? "Chưa có bản sửa."
          : vs
              .slice(1)
              .map(
                (v, i) =>
                  `<h3>v${vs[i].version_no} → v${v.version_no}</h3>${compare(vs[i].payload, v.payload)}`,
              )
              .join(""),
      );
    }
    case "run":
      return runDetail(value);
    case "original":
    case "latest":
      return replay(action, value);
    case "redeliver":
      await api(base + "/redeliver", {});
      break;
    case "retry":
      await api("/v1/agent-runs/" + value + "/retry", {});
      $("dialog").close();
      break;
    case "add":
      await api(base + "/sources", { sources: await getSource(), expected_seq: w.seq });
      break;
  }
  await refresh();
}
document.addEventListener("input", (e) => {
  if (e.target.dataset.line !== undefined) {
    draft ??= {};
    draft[e.target.dataset.line] = e.target.value;
  }
});
document.addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-action]");
  if (!b || busy) return;
  busy = true;
  b.disabled = true;
  try {
    await act(b);
  } catch (err) {
    if ($("dialog").open) $("dialog").close();
    toast(err.message);
  } finally {
    busy = false;
    b.disabled = false;
  }
});
async function init() {
  mode = (await api("/health/live")).mode;
  badge(mode);
  if (!wid) return home();
  await refresh();
  if (w.status === "succeeded") return;
  stream = new EventSource(base + "/events?after=" + w.seq);
  let timer;
  stream.onmessage = (e) => {
    if (Number(e.lastEventId) <= w.seq) return;
    clearTimeout(timer);
    timer = setTimeout(() => refresh().catch((err) => toast(err.message)), 130);
  };
}
init().catch((e) => toast(e.message));
