"use strict";

// Dùng vị trí trong chuỗi gốc để giữ nguyên cả CRLF và emoji ở các cảnh khác.
function splitScenes(content) {
  const marked = /^(?:#|\*\*|__|🎬)/u;
  const heading = /^\s*(?:#{1,6}\s*)?(?:\*\*|__)?(?:🎬\s*)?(?:cảnh|scene)\s*#?\d+[a-z]?(?=$|[\s.:()\[\]–—|*_-])/iu;
  const starts = [];
  let fence = "";
  for (const line of content.matchAll(/^[^\r\n]+/gm)) {
    const mark = line[0].trimStart().match(/^`{3,}|^~{3,}/)?.[0];
    if (mark) {
      if (!fence) fence = mark;
      else if (mark.startsWith(fence) && line[0].trim() === mark) fence = "";
    } else if (!fence) {
      const title = line[0].trim();
      const match = heading.exec(title);
      // Tránh tách câu văn như “Cảnh 2 cho thấy nhân vật đã thay đổi”.
      if (match && (marked.test(title) || /^(?:$|[.:()\[\]–—|_-])/.test(title.slice(match[0].length).trim()))) {
        starts.push(line.index);
      }
    }
  }
  return starts.map((start, index) => {
    const text = content.slice(start, starts[index + 1]).trimEnd();
    return { start, end: start + text.length, text };
  });
}

if (typeof module !== "undefined") module.exports = { splitScenes };
