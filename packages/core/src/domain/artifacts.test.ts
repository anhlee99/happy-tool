import { test } from "node:test";
import assert from "node:assert/strict";
import { assetsSchema, timelineSchema } from "./artifacts.ts";
import { buildTimeline } from "./timeline.ts";
import { storyboardSchema } from "./storyboard.ts";
import { defaultStyleKit } from "./styleKit.ts";

test("old timelines, channel kits and asset picks receive nested defaults", () => {
  const timeline = timelineSchema.parse({
    fps: 30, width: 1080, height: 1080, durationFrames: 9, kit: { voice: { speed: 1.2 } },
    clips: [{ beatId: "b01", startFrame: 0, durationFrames: 9, visual: { type: "text", text: "Một" } }],
  });
  assert.equal(timeline.kit.voice.measured.wordsPerMinute, 0);
  assert.deepEqual(timeline.kit.referenceImages, []);
  assert.deepEqual(timeline.credits, []);
  assert.equal(timeline.clips[0]?.transition, "cut");
  const assets = assetsSchema.parse({ beats: [{ beatId: "b01", visual: { kind: "image", path: "old.jpg" } }] });
  assert.equal(assets.beats[0]?.visual?.title, "");
  assert.deepEqual(assets.beats[0]?.problems, []);
});

test("title, text and missing-footage cards never double the captions, even on short cuts", () => {
  const storyboard = storyboardSchema.parse({ beats: ["title","text","image"].map((kind) => ({
    text: "Tại sao?", visual: { kind }, onScreenText: kind === "text" ? "" : "Câu hỏi",
  })) });
  const assets = assetsSchema.parse({ beats: storyboard.beats.map((beat) => ({
    beatId: beat.id, voice: { path: "test.wav", seconds: 1 },
  })) });
  const input = { storyboard, assets, title: "Chủ đề", kit: defaultStyleKit() };
  const { timeline } = buildTimeline(input);
  assert.deepEqual(timeline.captions, []);
  assert.deepEqual(timeline.clips[1]?.visual, { type: "text", text: "Tại sao?" });
  assert.throws(() => buildTimeline({ ...input, cut: [{ beatId:"b02" }, { beatId:"b02" }] }));
  const cut = buildTimeline({ ...input, cut: [{beatId:"b03",holdSeconds:0}] });
  assert.equal(cut.timeline.durationFrames,30);
});
