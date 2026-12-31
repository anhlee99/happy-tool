import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { VbeeTts } from "./vbee.ts";

const options = { appId: "example", token: "test-only", defaultVoice: "preset", measure: async () => 1.5 };
const request = { text: "Xin chào", voice: "", speed: 1.2, outBase: "" };

test("VBee sends sync parameters, respects voice overrides and measures returned audio", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vbee-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const voice of ["", "another"]) {
    const tts = new VbeeTts({ ...options, send: async (url, init) => {
      assert.equal(url, "https://api.vbee.vn/v1/tts");
      assert.equal(init?.method, "POST");
      const headers = new Headers(init.headers);
      assert.equal(headers.get("app-id"), options.appId);
      assert.equal(headers.get("authorization"), "Bearer " + options.token);
      assert.deepEqual(JSON.parse(String(init?.body)), {
        text: request.text, voiceCode: voice || "preset", speed: 1.2, mode: "sync", outputFormat: "mp3", bitrate: 128,
      });
      return new Response("sample", { headers: { "content-type": "audio/mpeg" } });
    } });
    const result = await tts.synthesize({ ...request, voice, outBase: path.join(dir, "test") });
    assert.equal(fs.readFileSync(result.file, "utf8"), "sample");
    assert.equal(result.seconds, 1.5);
    assert.equal(result.voice, voice || "preset");
  }
});

test("VBee fails before billing for missing credentials and unsupported input", async () => {
  const send = async () => assert.fail("unexpected network request");
  const tts = new VbeeTts({ ...options, send });
  await assert.rejects(tts.synthesize({ ...request, text: "á".repeat(301) }), /300/);
  await assert.rejects(tts.synthesize({ ...request, speed: 2 }), /1,9/);
  await assert.rejects(new VbeeTts({ ...options, token: "", send }).synthesize(request), /VBEE_ACCESS_TOKEN/);
});

test("VBee does not save JSON, expose upstream secrets or retry billed requests", async () => {
  let calls = 0;
  const tts = new VbeeTts({ ...options, send: async () => {
    calls++;
    return Response.json({ error: { message: options.token } }, { status: 401 });
  } });
  await assert.rejects(tts.synthesize(request), (error: Error) => error.message.includes("401") && !error.message.includes(options.token));
  assert.equal(calls, 1);
});
