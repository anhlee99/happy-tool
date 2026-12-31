import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildTimeline, checkBlueprint, checkScript, checkStoryboard, chunkForCaptions, countWords, defaultStyleKit, estimateScriptSeconds, extractJsonObject,
  blueprintSchema, measureTranscript, parseTranscript, resolveStoryboardPlan, scriptSchema, slugify, speechUnits, splitSentences, storyboardPlanSchema,
  stripNulls, type AssetPlan, type Script,
} from "./index.ts";

const codes = (findings: Array<{ code: string; level: string }>, level = "error") => findings.filter((f) => f.level === level).map((f) => f.code);

function makeScript(): Script {
  return scriptSchema.parse({
    title: "Vì sao bầu trời xanh",
    sections: [
      { name: "Mở", lines: [{ text: "Bầu trời không hề có màu xanh. Thứ bạn thấy là ánh sáng bị bẻ hướng." }] },
      {
        name: "Giải thích",
        lines: [
          { text: "Ánh sáng mặt trời gồm nhiều màu, và khi đi vào khí quyển, màu xanh có bước sóng ngắn nên bị các phân tử khí tán xạ mạnh nhất về mọi phía." },
          { speaker: "Bé Na", text: "Thế sao hoàng hôn lại đỏ?" },
        ],
      },
    ],
  });
}

test("slugify folds Vietnamese diacritics", () => {
  assert.equal(slugify("Đời sống & Khoa học!"), "doi-song-khoa-hoc");
  assert.equal(slugify("???", "x"), "x");
});

test("countWords counts Vietnamese syllables and keeps numbers whole", () => {
  assert.equal(countWords("Xin chào, đây là 3.5 tỷ người!"), 7);
});

test("splitSentences does not break decimals", () => {
  assert.deepEqual(splitSentences("Có 3.5 tỷ người. Thật sao? Đúng vậy!"), ["Có 3.5 tỷ người.", "Thật sao?", "Đúng vậy!"]);
});

test("chunkForCaptions never splits words and loses no text", () => {
  const text = "Ánh sáng mặt trời gồm nhiều màu, và khi đi vào khí quyển, màu xanh bị tán xạ mạnh nhất về mọi phía.";
  const chunks = chunkForCaptions(text, 30);
  assert.equal(chunks.join(" "), text);
  assert.ok(chunks.every((chunk) => chunk.length <= 34), chunks.join(" | "));
});

test("extractJsonObject tolerates fences, prose, trailing commas and raw newlines", () => {
  assert.deepEqual(extractJsonObject('Đây là kết quả:\n```json\n{"a": 1, "b": [1, 2,],}\n```\nXong.'), { a: 1, b: [1, 2] });
  assert.deepEqual(extractJsonObject('{"text": "dòng 1\ndòng 2"}'), { text: "dòng 1\ndòng 2" });
  assert.deepEqual(extractJsonObject('ví dụ {"x": 1} và câu trả lời {"x": 2, "y": {"z": 3}}'), { x: 2, y: { z: 3 } });
  assert.throws(() => extractJsonObject("không có gì"));
});

test("stripNulls removes nulls at any depth", () => {
  assert.deepEqual(stripNulls({ a: null, b: [1, null, { c: null, d: 2 }] }), { b: [1, { d: 2 }] });
});

test("script schema tolerates model quirks and numbers sections", () => {
  const script = scriptSchema.parse(stripNulls({ title: 12, titleOptions: "Một tiêu đề", sections: [{ name: "A", purpose: null, lines: [{ speaker: null, text: " xin chào " }] }] }));
  assert.equal(script.title, "12");
  assert.deepEqual(script.titleOptions, ["Một tiêu đề"]);
  assert.equal(script.sections[0]!.id, "s01");
  assert.equal(script.sections[0]!.lines[0]!.text, "xin chào");
});

test("checkScript flags wrong length and stage directions, and tells the word target", () => {
  const script = makeScript();
  const brief = { targetSeconds: 120, wordsPerMinute: 275, speakers: ["Bé Na"], referencePhrases: ["Nhưng khoan"] };
  const findings = checkScript(script, brief);
  assert.deepEqual(codes(findings), ["script.duration"]);
  assert.match(findings[0]!.message, /viết thêm/);

  const fits = { ...brief, targetSeconds: Math.round(estimateScriptSeconds(script, 275)) };
  assert.deepEqual(codes(checkScript(script, fits)), []);

  const withDirection = scriptSchema.parse({ title: "t", sections: [{ name: "a", lines: [{ text: "[nhạc dạo] Xin chào các bạn." }] }] });
  assert.ok(codes(checkScript(withDirection, { ...brief, targetSeconds: 2 })).includes("script.directions"));
  assert.deepEqual(codes(checkScript(script, fits), "warn"), []);
  assert.ok(codes(checkScript(script, { ...fits, speakers: ["Tí"] }), "warn").includes("script.speakers"));

  const borrowing = scriptSchema.parse({ title: "t", sections: [{ name: "a", lines: [{ text: "Nhưng khoan, còn một chuyện nữa." }] }] });
  assert.ok(codes(checkScript(borrowing, fits), "warn").includes("script.borrowed"));
});

test("speechUnits splits long sentences at commas and keeps every word", () => {
  const script = makeScript();
  const units = speechUnits(script);
  assert.deepEqual(units.map((u) => u.n), units.map((_, i) => i + 1));
  assert.equal(units.map((u) => u.text).join(" "), script.sections.flatMap((s) => s.lines).map((l) => l.text).join(" "));
  assert.ok(units.length >= 5, `expected the long sentence to be split, got ${units.length} units`);
  assert.equal(units.at(-1)!.speaker, "Bé Na");
  assert.ok(units.every((u) => countWords(u.text) >= 3));
});

test("resolveStoryboardPlan rebuilds text from unit numbers and reports gaps, overlaps and mixed speakers", () => {
  const script = makeScript();
  const units = speechUnits(script);
  const n = units.length;
  const visual = { kind: "footage", description: "trời", query: "blue sky clouds" };
  const beat = (from: number, to: number, query = `sky ${from}`) => ({ from, to, visual: { ...visual, query } });

  const good = storyboardPlanSchema.parse({ beats: [beat(1, 1), beat(2, 2), ...Array.from({ length: n - 3 }, (_, i) => beat(i + 3, i + 3)), beat(n, n)] });
  const resolved = resolveStoryboardPlan(good, units);
  assert.deepEqual(codes(resolved.findings), []);
  assert.equal(resolved.storyboard.beats.map((b) => b.text).join(" "), units.map((u) => u.text).join(" "));
  assert.equal(resolved.storyboard.beats.at(-1)!.speaker, "Bé Na");
  assert.deepEqual(codes(checkStoryboard(resolved.storyboard, script, { wordsPerMinute: 275, maxBeatSeconds: 8 })), []);

  const gap = storyboardPlanSchema.parse({ beats: [beat(1, 1), beat(3, n - 1), beat(n, n)] });
  assert.ok(codes(resolveStoryboardPlan(gap, units).findings).includes("storyboard.sequence"));

  const overlap = storyboardPlanSchema.parse({ beats: [beat(1, 2), beat(2, n - 1), beat(n, n)] });
  assert.ok(codes(resolveStoryboardPlan(overlap, units).findings).includes("storyboard.sequence"));

  const short = storyboardPlanSchema.parse({ beats: [beat(1, 2)] });
  assert.ok(codes(resolveStoryboardPlan(short, units).findings).includes("storyboard.sequence"));

  const mixed = storyboardPlanSchema.parse({ beats: [beat(1, 2), beat(3, n)] });
  assert.ok(codes(resolveStoryboardPlan(mixed, units).findings).includes("storyboard.span"));

  const outOfRange = storyboardPlanSchema.parse({ beats: [beat(1, n + 3)] });
  assert.deepEqual(codes(resolveStoryboardPlan(outOfRange, units).findings), ["storyboard.range"]);
});

test("checkStoryboard catches altered words, missing queries, non-English queries and long beats", () => {
  const script = makeScript();
  const units = speechUnits(script);
  const plan = storyboardPlanSchema.parse({
    beats: [
      { from: 1, to: 2, visual: { kind: "footage", description: "a", query: "bầu trời" } },
      { from: 3, to: units.length - 1, visual: { kind: "footage", description: "b", query: "" } },
      { from: units.length, to: units.length, visual: { kind: "text", description: "c" } },
    ],
  });
  const { storyboard } = resolveStoryboardPlan(plan, units);
  const found = codes(checkStoryboard(storyboard, script, { wordsPerMinute: 275, maxBeatSeconds: 3 }));
  assert.ok(found.includes("storyboard.query.lang"));
  assert.ok(found.includes("storyboard.query"));
  assert.ok(found.includes("storyboard.text"));
  assert.ok(found.includes("storyboard.long"));

  storyboard.beats[0]!.text = "Bầu trời có màu xanh.";
  const coverage = checkStoryboard(storyboard, script, { wordsPerMinute: 275, maxBeatSeconds: 30 }).find((f) => f.code === "storyboard.coverage");
  assert.ok(coverage, "altered words must be reported");
});

test("parseTranscript reads SRT, YouTube copy format, bracket stamps and plain text", () => {
  const srt = parseTranscript("1\n00:00:01,000 --> 00:00:03,500\nXin chào\ncác bạn\n\n2\n00:00:03,500 --> 00:00:06,000\nHôm nay <i>trời</i> đẹp");
  assert.deepEqual(srt, [{ start: 1, duration: 2.5, text: "Xin chào các bạn" }, { start: 3.5, duration: 2.5, text: "Hôm nay trời đẹp" }]);

  const youtube = parseTranscript("0:00\nxin chào\n0:04\nhôm nay\n1:02:03\nkết thúc");
  assert.deepEqual(youtube.map((s) => [s.start, s.duration, s.text]), [[0, 4, "xin chào"], [4, 3719, "hôm nay"], [3723, 0, "kết thúc"]]);

  assert.deepEqual(parseTranscript("[00:12] một\n[00:20] hai").map((s) => s.start), [12, 20]);
  assert.deepEqual(parseTranscript("Chỉ là văn bản.\nKhông có mốc."), [{ start: -1, duration: 0, text: "Chỉ là văn bản. Không có mốc." }]);
  assert.deepEqual(parseTranscript("  \n"), []);
});

test("measureTranscript computes speed from timing", () => {
  const segments = parseTranscript("0:00\nmột hai ba bốn năm sáu bảy tám chín mười.\n0:30\nmột hai ba bốn năm sáu bảy tám chín mười?\n1:00\nhết");
  const metrics = measureTranscript(segments);
  assert.equal(metrics.words, 21);
  // 20 words in the first 60 s; the last segment has no end time, so its one word is assumed to take 3 s.
  assert.equal(metrics.wordsPerMinute, 20);
  assert.equal(metrics.durationSec, 63);
  assert.equal(metrics.questionShare, 0.3);
  assert.equal(measureTranscript(parseTranscript("không có mốc thời gian")).wordsPerMinute, 0);
});

test("checkBlueprint rejects quotes that are not in the transcript", () => {
  const transcript = "Bạn có biết vì sao bầu trời xanh không? Câu trả lời nằm ở ánh sáng.";
  const base = {
    name: "Giải thích", summary: "x",
    content: { structure: [{ name: "a", percent: 30 }, { name: "b", percent: 40 }, { name: "c", percent: 30 }] },
    scriptTemplate: [{ section: "a", percent: 20 }, { section: "b", percent: 50 }, { section: "c", percent: 30 }],
    recipe: ["1", "2", "3", "4"],
    unknowns: ["hình ảnh"],
  };
  const good = blueprintSchema.parse({ ...base, evidence: [{ claim: "mở bằng câu hỏi", quote: "Bạn có biết vì sao bầu trời xanh không" }, { claim: "b", quote: "câu trả lời nằm ở ánh sáng" }, { claim: "c", quote: "vì sao bầu trời xanh" }] });
  assert.deepEqual(codes(checkBlueprint(good, transcript, false)), []);

  const invented = blueprintSchema.parse({ ...base, evidence: [{ claim: "a", quote: "bầu trời màu tím" }, { claim: "b", quote: "ánh sáng" }, { claim: "c", quote: "bầu trời" }] });
  assert.deepEqual(codes(checkBlueprint(invented, transcript, false)), ["blueprint.evidence.quote"]);

  const empty = blueprintSchema.parse({ ...base, evidence: [{ claim:"a", quote:"" }, {claim:"b",quote:"trời"}, {claim:"c",quote:"trời"}] });
  assert.deepEqual(codes(checkBlueprint(empty, transcript, false)), ["blueprint.evidence","blueprint.evidence.quote"]);
  const leaking = blueprintSchema.parse({ ...base, evidence: good.evidence, voice: { signaturePhrases: ["Câu trả lời nằm ở"] }, scriptTemplate: [{ section: "a", percent: 50, instructions: "Mở bằng 'Câu trả lời nằm ở'" }, { section: "b", percent: 30 }, { section: "c", percent: 20 }] });
  assert.deepEqual(codes(checkBlueprint(leaking, transcript, false)), ["blueprint.template.wording"]);

  const silent = blueprintSchema.parse({ ...base, unknowns: [], evidence: good.evidence });
  assert.ok(codes(checkBlueprint(silent, transcript, false), "warn").includes("blueprint.unknowns"));
  assert.ok(!codes(checkBlueprint(silent, transcript, true), "warn").includes("blueprint.unknowns"));
});

test("buildTimeline follows measured voice length and never leaves a beat without a picture", () => {
  const script = makeScript();
  const units = speechUnits(script);
  const plan = storyboardPlanSchema.parse({
    beats: [
      { from: 0, to: 0, visual: { kind: "title" }, onScreenText: "Bầu trời" },
      { from: 1, to: 2, visual: { kind: "footage", query: "sky" }, onScreenText: "Tán xạ" },
      { from: 3, to: units.length - 1, visual: { kind: "footage", query: "sun", description: "mặt trời" } },
      { from: units.length, to: units.length, visual: { kind: "image", query: "sunset" } },
    ],
  });
  const { storyboard } = resolveStoryboardPlan(plan, units);
  const voice = (seconds: number) => ({ path: "c/p/voice/x.wav", seconds, provider: "t", voice: "v", key: "k" });
  const pick = { kind: "video" as const, path: "c/p/footage/a.mp4", seconds: 9, width: 1920, height: 1080, provider: "p", sourceId: "1", sourceUrl: "", license: "CC BY 4.0", attribution: "A, CC BY 4.0", query: "sky", title: "A" };
  const assets: AssetPlan = {
    beats: [
      { beatId: "b01", voice: null, visual: null, problems: [] },
      { beatId: "b02", voice: voice(4), visual: pick, problems: [] },
      { beatId: "b03", voice: voice(6.5), visual: null, problems: [] },
      { beatId: "b04", voice: null, visual: { ...pick, kind: "image", path: "c/p/footage/b.jpg", seconds: 0 }, problems: [] },
    ],
  };
  const { timeline, findings } = buildTimeline({ title: "T", storyboard, assets, kit: defaultStyleKit() });

  assert.deepEqual(timeline.clips.map((c) => c.visual.type), ["title", "video", "text", "image"]);
  assert.deepEqual(timeline.clips.map((c) => c.durationFrames), [75, 128, 203, 75]);
  assert.equal(timeline.durationFrames, 481);
  assert.deepEqual(timeline.clips.map((c) => c.startFrame), [0, 75, 203, 406]);
  assert.equal(timeline.clips[0]!.transition, "cut");
  assert.equal(timeline.clips[1]!.overlayText, "Tán xạ");
  // Without footage the card shows the spoken words (not the crew's visual description), and captions are not doubled.
  assert.equal((timeline.clips[2]!.visual as { text: string }).text, storyboard.beats[2]!.text);
  assert.equal(timeline.captions.filter((c) => c.startFrame >= 203 && c.endFrame <= 406).length, 0);
  assert.deepEqual(timeline.credits, ["A, CC BY 4.0"]);
  assert.deepEqual(codes(findings), ["timeline.voice"]);
  assert.deepEqual(codes(findings, "warn"), ["timeline.fallback"]);

  // Captions tile each voiced clip exactly, in order, without overlap.
  const second = timeline.captions.filter((c) => c.startFrame >= 75 && c.endFrame <= 203);
  assert.equal(second[0]!.startFrame, 75);
  assert.equal(second.at(-1)!.endFrame, 75 + 120);
  for (let i = 1; i < timeline.captions.length; i += 1) assert.ok(timeline.captions[i]!.startFrame >= timeline.captions[i - 1]!.endFrame);
  assert.equal(second.map((c) => c.text).join(" "), storyboard.beats[1]!.text);
});
