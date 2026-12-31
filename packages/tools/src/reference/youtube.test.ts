import assert from "node:assert/strict";
import { test } from "node:test";
import { parseJson3, pickCaptionTrack, youtubeId } from "./youtube.ts";

test("YouTube accepts public video links only on recognized hosts", () => {
  const id = "aB_12-34567";
  for (const link of ["youtu.be/", "www.youtube.com/watch?v=", "m.youtube.com/shorts/", "youtube-nocookie.com/embed/", "youtube.com/live/"]) {
    assert.equal(youtubeId("https://" + link + id + "#time"), id);
  }
  for (const link of ["https://youtube.com.example/watch?v=" + id, "ftp://youtu.be/" + id, "https://youtu.be/short", ""]) assert.equal(youtubeId(link), null);
});

test("json3 skips empty events and joins fragments without inserting spaces", () => {
  assert.deepEqual(parseJson3({events: [{}, {segs:[{utf8:"\n"}]}, { tStartMs: 250, dDurationMs: 1200,
    segs: [{utf8:"Bóng "},{utf8:"nắng"},{utf8:"!"}] }]}), [{ start:0.25, duration:1.2, text:"Bóng nắng!" }]);
});

test("language variants match, unrelated prefixes do not, human captions win", () => {
  const tracks = ["vie", "vi", "vi-VN"].map((language_code,i) => ({ language_code, kind:i===1?"asr":"", base_url:"" }));
  assert.equal(pickCaptionTrack(tracks, "VI"), tracks[2]);
  assert.equal(pickCaptionTrack(tracks.slice(0,2), "vi-VN"), tracks[1]);
  assert.equal(pickCaptionTrack([], "en"), null);
});
