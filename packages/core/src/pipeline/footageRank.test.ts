import assert from "node:assert/strict";
import { test } from "node:test";
import type { FootageCandidate } from "../tools/types.ts";
import { keywordsOf, rankCandidates, relevance, searchVariants } from "./footageRank.ts";

function candidate(patch: Partial<FootageCandidate>): FootageCandidate {
  return {
    provider: "p", sourceId: "1", kind: "video", url: "u", extension: ".mp4", width: 1920, height: 1080, seconds: 10,
    pageUrl: "", license: "", attribution: "", title: "", keywords: "", ...patch,
  };
}

test("keywordsOf drops filler and plural endings", () => {
  assert.deepEqual(keywordsOf("File: The Clouds over a glass of water (video)"), ["cloud", "glass", "water"]);
});

test("relevance counts shared keywords and is null when nothing is known", () => {
  assert.equal(relevance("child pointing at sky", candidate({ keywords: "Eccentric jupiter animation" })), 0);
  assert.equal(relevance("child pointing at sky", candidate({ keywords: "A child points to the evening sky" })), 1);
  assert.equal(relevance("stadium crowd aerial", candidate({ keywords: "crowds at the old stadium" })), 2 / 3);
  assert.equal(relevance("stadium crowd", candidate({ keywords: "" })), null);
});

test("searchVariants shortens the search step by step", () => {
  assert.deepEqual(searchVariants("sunset red sky timelapse"), ["sunset red sky timelapse", "sunset red sky", "sunset red"]);
  assert.deepEqual(searchVariants("glass water"), ["glass water"]);
  assert.deepEqual(searchVariants("  "), []);
});

test("rankCandidates drops unrelated and taken items and prefers matching, well-shaped ones", () => {
  const options = { query: "desert dunes sky", orientation: "landscape", needSeconds: 5, taken: new Set(["p:taken"]) };
  const ranked = rankCandidates([
    candidate({ sourceId: "unrelated", keywords: "jupiter orbit animation" }),
    candidate({ sourceId: "taken", keywords: "desert dunes sky" }),
    candidate({ sourceId: "portrait", keywords: "desert dunes sky", width: 1080, height: 1920 }),
    candidate({ sourceId: "partial", keywords: "sky at noon" }),
    candidate({ sourceId: "best", keywords: "sand dunes in the desert under a blue sky" }),
    candidate({ sourceId: "unknown", keywords: "" }),
  ], options);
  assert.deepEqual(ranked.map((item) => item.sourceId), ["best", "portrait", "unknown"]);
});

test("shared prefixes and a single incidental tag do not justify an unrelated image", () => {
  assert.equal(relevance("earth",candidate({keywords:"earthquake"})),0);
  assert.equal(rankCandidates([candidate({keywords:"Mars from space"})],{ query:"earth atmosphere from space", orientation:"landscape",needSeconds:4,taken:new Set() }).length,0);
});

test("manual picking allows rejection and only accepts choices in the candidate list", async () => {
  const { pickSchema, checkPick } = await import("./pick.ts");
  assert.equal(pickSchema.safeParse({ choice: -1, reason: "x" }).success, false);
  assert.deepEqual(checkPick(0, 2), []);
  assert.deepEqual(checkPick(2, 2), []);
  assert.equal(checkPick(3, 2)[0]?.code, "pick.range");
});
