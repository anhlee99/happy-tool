"use strict";

const $ = (selector, root = document) => root.querySelector(selector);

const KINDS = [
  ["format", "Định dạng đầu ra"],
  ["outline", "Khung dàn ý"],
  ["voice", "Giọng văn"],
  ["visual", "Hình ảnh · video"],
  ["pacing", "Nhịp dựng · video"],
];
const KIND_LABEL = Object.fromEntries(KINDS);
const STATUS = { running: "Đang chạy", waiting_user: "Chờ bạn", failed: "Lỗi", done: "Hoàn tất" };
const STAGE = {
  clarify: "Làm rõ yêu cầu",
  research: "Gom nội dung",
  angle: "Chọn góc",
  write: "Viết",
  review: "Duyệt",
  done: "Xong",
};
const ACTION = {
  set_brief: "Lập brief",
  ask_user: "Hỏi người dùng",
  research: "Gom nội dung",
  propose_angles: "Đề xuất góc",
  set_angle: "Chốt góc",
  write_draft: "Viết bản nháp",
  review_draft: "Duyệt bản nháp",
  reply: "Trả lời",
  invalid: "Phản hồi sai định dạng",
};
const VERDICT = { pass: "review: đạt", revise: "review: cần sửa", unknown: "review: không rõ" };

let view = "new";
let styles = [];
let current = null; // trạng thái phiên đang mở
let shownDraft = null; // bản nháp cũ đang xem; null nghĩa là xem bản mới nhất
let draftCount = 0;
let timelineKey = "";
let timer = null;

// ---------- Tiện ích ----------

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "class") el.className = value;
    else if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (value === true) el.setAttribute(key, "");
    else if (value !== false && value != null) el.setAttribute(key, value);
  }
  for (const child of children.flat()) {
    if (child != null && child !== false) el.append(child);
  }
  return el;
}

function detail(data) {
  if (!data) return "";
  if (typeof data.detail === "string") return data.detail;
  if (Array.isArray(data.detail)) {
    return data.detail.map((d) => `${(d.loc || []).slice(1).join(".")}: ${d.msg}`).join("; ");
  }
  return "";
}

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  if (res.status !== 204) {
    try {
      data = await res.json();
    } catch {
      data = null;
    }
  }
  if (!res.ok) throw new Error(detail(data) || `Lỗi ${res.status}`);
  return data;
}

function showError(error) {
  const alert = $("#alert");
  alert.textContent = error.message || String(error);
  alert.hidden = false;
}

/** Chạy một thao tác, hiện lỗi nếu có. Trả về true khi thành công. */
async function guard(task) {
  try {
    $("#alert").hidden = true;
    await task();
    return true;
  } catch (error) {
    showError(error);
    return false;
  }
}

// ---------- Điều hướng ----------

function show(name) {
  view = name;
  for (const section of document.querySelectorAll("main > section")) {
    section.hidden = section.id !== `view-${name}`;
  }
  if (name !== "session") {
    clearTimeout(timer);
    current = null;
    markCurrentSession();
  }
  if (name === "styles") renderStyleList();
  if (name === "topics") guard(loadTopicView);
}

// ---------- Style ----------

async function loadStyles() {
  styles = await api("GET", "/v1/styles");
  for (const box of document.querySelectorAll("[data-styles]")) fillStylePicker(box);
  if (current) setPicked($("#style-box [data-styles]"), current.styles);
}

function fillStylePicker(box) {
  const chosen = pickedStyles(box);
  box.replaceChildren(
    ...KINDS.map(([kind, label]) => {
      const options = styles
        .filter((s) => s.kind === kind)
        .map((s) => h("option", { value: s.id, title: s.description }, `${s.name} (v${s.version})`));
      const select = h("select", { "data-kind": kind }, h("option", { value: "" }, "— Không —"), options);
      const hint = h("small");
      select.addEventListener("change", () => {
        hint.textContent = select.selectedOptions[0]?.title || "";
      });
      return h("label", {}, label, select, hint);
    }),
  );
  setPicked(box, chosen);
}

function pickedStyles(box) {
  return [...box.querySelectorAll("select")].map((s) => s.value).filter(Boolean);
}

/** Chọn sẵn các style theo danh sách {id, kind, name, version}. Thêm lựa chọn nếu là phiên bản cũ. */
function setPicked(box, items) {
  for (const select of box.querySelectorAll("select")) select.value = "";
  for (const item of items) {
    if (typeof item === "string") {
      for (const select of box.querySelectorAll("select")) {
        if ([...select.options].some((o) => o.value === item)) select.value = item;
      }
      continue;
    }
    const select = box.querySelector(`select[data-kind="${item.kind}"]`);
    if (!select) continue;
    if (![...select.options].some((o) => o.value === item.id)) {
      select.append(h("option", { value: item.id }, `${item.name} (v${item.version}, bản cũ)`));
    }
    select.value = item.id;
  }
  for (const select of box.querySelectorAll("select")) select.dispatchEvent(new Event("change"));
}

/** Bỏ dấu và chữ hoa để tìm "giong van" vẫn ra "Giọng văn". */
function plain(text) {
  return (text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();
}

function renderStyleList() {
  const kind = $("#style-kind").value;
  const words = plain($("#style-search").value).split(/\s+/).filter(Boolean);
  const shown = styles.filter((s) => {
    if (kind && s.kind !== kind) return false;
    const haystack = plain(`${s.name} ${s.description} ${s.body}`);
    return words.every((word) => haystack.includes(word));
  });
  $("#style-count").textContent =
    shown.length === styles.length
      ? `${styles.length} style`
      : `Hiện ${shown.length} trên ${styles.length} style`;
  if (!shown.length) {
    $("#style-list").replaceChildren(h("li", { class: "muted" }, "Không có style nào khớp bộ lọc."));
    return;
  }
  $("#style-list").replaceChildren(
    ...shown.map((s) =>
      h(
        "li",
        {},
        h("div", { class: "kind" }, KIND_LABEL[s.kind]),
        h("strong", {}, `${s.name} (v${s.version})`),
        s.description ? h("div", { class: "muted" }, s.description) : null,
        h("details", { open: words.length > 0 }, h("summary", {}, "Nội dung"), h("pre", {}, s.body)),
        h(
          "div",
          { class: "row" },
          h("button", { type: "button", onclick: () => editStyle(s) }, "Sửa"),
          h("button", { type: "button", onclick: () => archiveStyle(s) }, "Lưu trữ"),
        ),
      ),
    ),
  );
}

function editStyle(s) {
  const form = $("#style-form");
  form.elements.kind.value = s.kind;
  form.elements.name.value = s.name;
  form.elements.description.value = s.description;
  form.elements.body.value = s.body;
  $("#style-form-title").textContent = `Sửa «${s.name}» (lưu thành v${s.version + 1})`;
  form.elements.body.focus();
}

async function archiveStyle(s) {
  if (!confirm(`Lưu trữ style «${s.name}»? Các phiên đang dùng không bị ảnh hưởng.`)) return;
  await guard(async () => {
    await api("DELETE", `/v1/styles/${s.id}`);
    await loadStyles();
    renderStyleList();
  });
}

// ---------- Chủ đề và bài học ----------

async function loadTopics() {
  const topics = await api("GET", "/v1/topics");
  $("#topic-list").replaceChildren(...topics.map((t) => h("option", { value: t.name })));
  return topics;
}

async function loadTopicView() {
  const topics = await loadTopics();
  const select = $("#topic-select");
  const previous = select.value;
  select.replaceChildren(
    ...topics.map((t) => h("option", { value: t.id }, `${t.name} (${t.sessions} bài, ${t.lessons} bài học)`)),
  );
  if (topics.some((t) => t.id === previous)) select.value = previous;
  await loadLessons();
}

async function loadLessons() {
  const id = $("#topic-select").value;
  const list = $("#lesson-list");
  $("#lesson-form").hidden = !id;
  if (!id) {
    list.replaceChildren(h("li", { class: "muted" }, "Chưa có chủ đề nào. Chủ đề được tạo khi bạn bắt đầu một bài."));
    return;
  }
  const topic = await api("GET", `/v1/topics/${id}`);
  const items = topic.lessons.map((lesson) =>
    h(
      "li",
      {},
      h("div", { class: "kind" }, lesson.source === "user" ? "Bạn nhập" : "Agent rút ra"),
      h("div", {}, lesson.content),
      h("button", { type: "button", onclick: () => removeLesson(lesson.id) }, "Xóa"),
    ),
  );
  list.replaceChildren(...(items.length ? items : [h("li", { class: "muted" }, "Chưa có bài học.")]));
}

async function removeLesson(id) {
  await guard(async () => {
    await api("DELETE", `/v1/lessons/${id}`);
    await loadTopicView();
  });
}

// ---------- Danh sách phiên ----------

async function loadSessions() {
  const sessions = await api("GET", "/v1/sessions");
  $("#sessions").replaceChildren(
    ...sessions.map((s) =>
      h(
        "li",
        {},
        h(
          "button",
          { type: "button", "data-session": s.id, onclick: () => openSession(s.id) },
          s.title,
          h("small", {}, `${s.topic} · ${STATUS[s.status] || s.status}`),
        ),
      ),
    ),
  );
  markCurrentSession();
}

function markCurrentSession() {
  for (const button of document.querySelectorAll("#sessions button")) {
    button.classList.toggle("current", Boolean(current) && button.dataset.session === current.id);
  }
}

// ---------- Phiên đang mở ----------

async function openSession(id) {
  await guard(async () => {
    const state = await api("GET", `/v1/sessions/${id}`);
    showSession(state);
  });
}

function showSession(state) {
  show("session");
  current = state;
  shownDraft = null;
  draftCount = state.drafts.length;
  timelineKey = "";
  $("#edit-form").hidden = true;
  $("#composer").elements.text.value = "";
  setPicked($("#style-box [data-styles]"), state.styles);
  renderSession();
  markCurrentSession();
  schedule();
}

function schedule() {
  clearTimeout(timer);
  if (view === "session" && current && current.status === "running") {
    timer = setTimeout(refresh, 1500);
  }
}

async function refresh() {
  if (!current) return;
  const id = current.id;
  const before = current.status;
  try {
    const state = await api("GET", `/v1/sessions/${id}`);
    if (!current || current.id !== id) return;
    current = state;
    renderSession();
    if (state.status !== before) loadSessions().catch(showError);
  } catch (error) {
    showError(error);
  }
  schedule();
}

async function act(type, data = {}) {
  if (!current) return false;
  const ok = await guard(async () => {
    current = await api("POST", `/v1/sessions/${current.id}/actions`, { type, ...data });
    renderSession();
  });
  schedule();
  loadSessions().catch(showError);
  return ok;
}

function renderSession() {
  const s = current;
  const running = s.status === "running";
  $("#s-title").textContent = s.title;
  const badge = $("#s-status");
  badge.textContent = STATUS[s.status] || s.status;
  badge.className = `badge ${s.status}`;
  const styleNames = s.styles.map((x) => x.name).join(", ") || "không có style";
  $("#s-meta").textContent = `${s.topic.name} · ${STAGE[s.stage] || s.stage} · ${styleNames}`;
  $("#stop").hidden = !running;
  $("#retry").hidden = s.status !== "failed";
  $("#send").disabled = running;
  $("#apply-styles").disabled = running;
  renderTimeline();
  renderDraft();
}

function renderTimeline() {
  const s = current;
  const key = JSON.stringify([s.id, s.status, s.waiting_for, s.events]);
  if (key === timelineKey) return;
  timelineKey = key;
  const angleEvents = s.events.filter((e) => e.kind === "agent" && e.payload.kind === "angles");
  const activeAngles =
    s.waiting_for === "angle" && angleEvents.length ? angleEvents[angleEvents.length - 1].id : null;
  const nodes = s.events.map((e) => eventNode(e, e.id === activeAngles));
  if (s.status === "running") nodes.push(h("div", { class: "msg note" }, "Agent đang làm việc…"));
  const timeline = $("#timeline");
  timeline.replaceChildren(...nodes);
  timeline.scrollTop = timeline.scrollHeight;
}

function eventNode(event, active) {
  const p = event.payload;
  if (event.kind === "user") return h("div", { class: "msg user" }, p.text);
  if (event.kind === "note") return h("div", { class: "msg note" }, p.text);
  if (event.kind === "error") return h("div", { class: "msg error" }, `Lỗi: ${p.message}`);
  if (event.kind === "step") return stepNode(p);
  if (p.kind === "questions") {
    const items = (p.questions || []).map((q) => h("li", {}, q));
    return h("div", { class: "msg agent" }, "Tôi cần hỏi thêm:", h("ol", {}, items));
  }
  if (p.kind === "angles") {
    const cards = (p.angles || []).map((a, i) =>
      h(
        "div",
        { class: "angle" },
        h("strong", {}, `${i + 1}. ${a.title}`),
        a.summary,
        a.why ? h("div", { class: "muted" }, `Vì sao: ${a.why}`) : null,
        active ? h("button", { type: "button", onclick: () => chooseAngle(i + 1) }, "Chọn góc này") : null,
      ),
    );
    return h("div", { class: "msg agent" }, "Bạn muốn bài đi theo góc nào?", cards);
  }
  return h("div", { class: "msg agent" }, p.message || "");
}

function stepNode(p) {
  const pending = p.ok === null || p.ok === undefined;
  const label = pending ? "đang chạy…" : p.ok ? "xong" : "lỗi";
  const cls = pending ? "" : p.ok ? "state-ok" : "state-bad";
  const hasArgs = p.args && Object.keys(p.args).length > 0;
  return h(
    "details",
    { class: "step" },
    h("summary", {}, `${ACTION[p.action] || p.action} · `, h("span", { class: cls }, label)),
    p.thought ? h("div", {}, p.thought) : null,
    hasArgs ? h("pre", {}, JSON.stringify(p.args, null, 2)) : null,
    p.observation ? h("pre", {}, p.observation) : null,
  );
}

async function chooseAngle(index) {
  const box = $("#composer").elements.text;
  if (await act("choose_angle", { index, note: box.value.trim() })) box.value = "";
}

// ---------- Bản nháp ----------

function renderContent(draft, running, isLatest) {
  const box = $("#draft-content");
  const scenes = splitScenes(draft.content);
  box.replaceChildren();
  box.scrollTop = 0;
  if (!scenes.length) {
    box.append(h("pre", {}, draft.content));
    return;
  }
  const intro = draft.content.slice(0, scenes[0].start).trim();
  if (intro) box.append(h("pre", {}, intro));
  for (const [index, scene] of scenes.entries()) {
    const [first, ...lines] = scene.text.split(/\r?\n/);
    const title = first.trim().replace(/^#+\s*/, "").replace(/\*\*|__/g, "");
    const copy = h("button", { type: "button", onclick: () => guard(async () => {
      await navigator.clipboard.writeText(scene.text);
      copy.textContent = "Đã chép";
      setTimeout(() => { copy.textContent = "Chép cảnh"; }, 1600);
    }) }, "Chép cảnh");
    const edit = h("button", { type: "button", disabled: running || !isLatest,
      title: !isLatest ? "Chọn phiên bản mới nhất để sửa từng cảnh" : "Lưu thành phiên bản mới",
      onclick: () => editScene(draft, scene, index, title) }, "Sửa cảnh");
    box.append(h("section", { class: "scene" },
      h("div", { class: "row" }, h("strong", {}, title), copy, edit),
      h("pre", {}, lines.join("\n"))));
  }
}

function editScene(draft, scene, index, title) {
  const dialog = $("#scene-dialog");
  const form = $("form", dialog);
  const input = form.elements.content;
  const error = $("#scene-error");
  $("#scene-label").textContent = title;
  input.value = scene.text;
  error.textContent = "";
  form.onsubmit = async (event) => {
    event.preventDefault();
    const value = input.value.trim();
    const parts = splitScenes(value);
    if (parts.length !== 1 || parts[0].start !== 0) {
      error.textContent = "Giữ một tiêu đề Cảnh kèm số ở đầu. Để tách hoặc gộp cảnh, hãy dùng Sửa tay.";
      return;
    }
    const content = draft.content.slice(0, scene.start) + value + draft.content.slice(scene.end);
    if (splitScenes(content).length !== splitScenes(draft.content).length) {
      error.textContent = "Số cảnh đã thay đổi. Kiểm tra tiêu đề và các dấu mở, đóng khối mã.";
      return;
    }
    const save = $("button[type=submit]", form);
    save.disabled = true;
    const ok = await act("edit_draft", { content, base_version: draft.version });
    save.disabled = false;
    if (!ok) {
      error.textContent = $("#alert").textContent;
      return;
    }
    dialog.close();
    document.querySelectorAll("#draft-content .scene")[index]?.scrollIntoView({ block: "nearest" });
  };
  dialog.showModal();
}

function renderDraft() {
  const s = current;
  const select = $("#draft-version");
  const has = s.drafts.length > 0;
  $("#draft-empty").hidden = has;
  select.hidden = !has;
  if (!has) {
    $("#draft-view").hidden = true;
    $("#draft-meta").textContent = "";
    return;
  }
  if (s.drafts.length !== draftCount) {
    draftCount = s.drafts.length;
    shownDraft = null; // có bản mới thì quay về xem bản mới nhất
  }
  select.replaceChildren(
    ...s.drafts.map((d) =>
      h("option", { value: d.version }, `Phiên bản ${d.version} · ${d.author === "agent" ? "agent viết" : "bạn sửa"}`),
    ),
  );
  const draft = shownDraft || s.draft;
  const isLatest = draft.version === s.draft.version;
  select.value = String(draft.version);
  const verdict = draft.verdict ? ` · ${VERDICT[draft.verdict] || draft.verdict}` : "";
  $("#draft-meta").textContent = `${draft.words} chữ${verdict}`;
  $("#draft-title").textContent = draft.title;
  renderContent(draft, s.status === "running", isLatest);
  $("#draft-review").hidden = !draft.review;
  $("#draft-review-text").textContent = draft.review || "";
  const editing = !$("#edit-form").hidden;
  $("#draft-view").hidden = editing;
  const running = s.status === "running";
  $("#edit-draft").disabled = running;
  $("#accept-form").hidden = !isLatest || running;
}

async function selectDraft(version) {
  await guard(async () => {
    if (version === current.draft.version) shownDraft = null;
    else shownDraft = await api("GET", `/v1/sessions/${current.id}/drafts/${version}`);
    renderDraft();
  });
}

function startEdit() {
  const draft = shownDraft || current.draft;
  const form = $("#edit-form");
  form.dataset.base = current.draft.version;
  form.elements.title.value = draft.title;
  form.elements.content.value = draft.content;
  form.hidden = false;
  $("#draft-view").hidden = true;
  form.elements.content.focus();
}

function stopEdit() {
  $("#edit-form").hidden = true;
  if (current) renderDraft();
}

// ---------- Sự kiện ----------

document.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-view]");
  if (button) show(button.dataset.view);
});

$("#new-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  await guard(async () => {
    const state = await api("POST", "/v1/sessions", {
      request: form.elements.request.value,
      topic: form.elements.topic.value.trim(),
      style_ids: pickedStyles($("[data-styles]", form)),
      materials: form.elements.materials.value,
    });
    form.elements.request.value = "";
    form.elements.materials.value = "";
    showSession(state);
    await loadSessions();
    loadTopics().catch(showError);
  });
});

$("#composer").addEventListener("submit", async (event) => {
  event.preventDefault();
  const box = event.currentTarget.elements.text;
  const text = box.value.trim();
  if (!text || !current || current.status === "running") return;
  if (await act("message", { text })) box.value = "";
});

$("#composer").elements.text.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    $("#composer").requestSubmit();
  }
});

$("#stop").addEventListener("click", () => act("stop"));
$("#retry").addEventListener("click", () => act("retry"));
$("#apply-styles").addEventListener("click", () =>
  act("set_styles", { style_ids: pickedStyles($("#style-box [data-styles]")) }),
);

$("#draft-version").addEventListener("change", (event) => selectDraft(Number(event.target.value)));
$("#edit-draft").addEventListener("click", startEdit);
$("#cancel-scene").addEventListener("click", () => $("#scene-dialog").close());
$("#cancel-edit").addEventListener("click", stopEdit);
$("#copy-draft").addEventListener("click", () =>
  guard(async () => {
    const draft = shownDraft || current.draft;
    await navigator.clipboard.writeText(`# ${draft.title}\n\n${draft.content}`);
  }),
);

$("#edit-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const data = { base_version: Number(form.dataset.base), content: form.elements.content.value, title: form.elements.title.value.trim() || null };
  if (await act("edit_draft", data)) stopEdit();
});

$("#accept-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const rating = form.elements.rating.value ? Number(form.elements.rating.value) : null;
  if (await act("accept", { rating, comment: form.elements.comment.value.trim() })) {
    form.reset();
    // Việc rút bài học chạy nền sau khi chấp nhận. Tải lại một lần để thấy kết quả.
    clearTimeout(timer);
    timer = setTimeout(refresh, 3000);
  }
});

$("#style-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  await guard(async () => {
    await api("POST", "/v1/styles", {
      kind: form.elements.kind.value,
      name: form.elements.name.value.trim(),
      description: form.elements.description.value.trim(),
      body: form.elements.body.value,
    });
    form.reset();
    await loadStyles();
    renderStyleList();
  });
});

$("#style-form").addEventListener("reset", () => {
  $("#style-form-title").textContent = "Style mới";
});

$("#style-kind").addEventListener("change", renderStyleList);
$("#style-search").addEventListener("input", renderStyleList);

$("#topic-select").addEventListener("change", () => guard(loadLessons));

$("#lesson-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  await guard(async () => {
    await api("POST", `/v1/topics/${$("#topic-select").value}/lessons`, { content: form.elements.content.value.trim() });
    form.reset();
    await loadTopicView();
  });
});

guard(async () => {
  await Promise.all([loadStyles(), loadTopics(), loadSessions()]);
});
