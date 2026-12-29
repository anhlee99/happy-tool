const test = require("node:test");
const assert = require("node:assert/strict");
const { splitScenes } = require("../studio/static/scenes.js");

test("Keep preamble, emoji, CRLF, timestamps and untouched scenes", () => {
  const doc = "🎥 Dẫn\r\n### Cảnh 1 (3 giây)\r\nXin chào\r\n\r\n**Cảnh 02:**\r\nB\r\n## Scene 3 — End\r\nC";
  const parts = splitScenes(doc);
  assert.equal(parts.length, 3);
  const {start, end, text} = parts[1];
  assert.equal(text, "**Cảnh 02:**\r\nB");
  assert.equal(doc.slice(0,start) + "X" + doc.slice(end), doc.replace(text,"X"));
});

test("Prose and fenced examples stay intact", () => {
  assert.deepEqual(splitScenes("## Cảnh báo\nCảnh 2 cho thấy nhân vật đã thay đổi\n~~~md\n### Cảnh 1\n~~~"), []);
  assert.equal(splitScenes("Cảnh 1: Sáng\nA").length, 1);
});
