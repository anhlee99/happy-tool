/** End-to-end smoke test. All writes, including prompt edits, go to a disposable studio. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { serve } from "@hono/node-server";
import { chromium } from "playwright-core";
import { defaultStyleKit, loadConfig, saveEditedScript, saveEditedStoryboard, type AssetPlan, type Timeline } from "@studio/core";
import { findBrowser } from "@studio/renderer";
import { createApp } from "../apps/server/src/app.ts";
import { createHost } from "../apps/server/src/host.ts";
import { encodeWav } from "../packages/tools/src/tts/sherpa.ts";

const config = loadConfig();
const executable = findBrowser(config.render.browserExecutable, path.join(config.dataDir, "browsers"));
if (!executable) throw new Error("Cần chạy npm run setup:browser trước khi kiểm thử.");
const browser = await chromium.launch({ executablePath: executable.executable });
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "studio-ui-"));
const skillsDir = path.join(temp, "skills");
fs.cpSync("skills", skillsDir, { recursive: true });
const studio = createHost({
  dbPath: ":memory:", skillsDir, workspaceDir: path.join(temp, "work"), imageProvider: "manual",
  llm: { ...config.llm, provider: "manual" }, footage: { providers: [], pexelsKey: "", pixabayKey: "" },
  tts: { ...config.tts, provider: "fixture" },
});
const app = createApp(studio, { webDir: path.resolve("apps/web/dist"), allowedHosts: ["127.0.0.1"] });
const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 });
const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
page.setDefaultTimeout(12000);
const errors: string[] = [];
page.on("pageerror", (error) => errors.push(error.message));
page.on("response", (response) => { if (response.status() >= 400) errors.push(response.url()); });
const root = "http://127.0.0.1:" + (server.address() as { port: number }).port + "/#/";
const go = async (route: string) => {
  await page.goto(root + route);
  await page.locator("h1").first().waitFor();
};
const click = (name: string) => page.getByRole("button", { name, exact: true }).first().click();
const post = async (button: string, endpoint: string) => {
  const response = page.waitForResponse((r) => r.url().endsWith(endpoint) && r.request().method() !== "GET");
  await click(button);
  assert.ok((await response).ok(), endpoint);
};
const lines = [
  "Đã bao giờ bạn thấy bóng mình dài hơn cả chiếc xe buýt chưa?",
  "Đặt một cây bút đứng trên bàn rồi chiếu đèn từ bên cạnh.",
  "Hạ đèn xuống, bóng bút vươn dài. Nâng đèn lên, chiếc bóng co lại ngay trước mắt bạn.",
  "Ánh sáng đi thẳng, còn cây bút chắn một phần ánh sáng ấy. Vùng tối trên mặt bàn chính là bóng bút.",
  "Thử đo bóng bạn vào buổi trưa và cuối chiều. Lần nào dài hơn?",
];
const script = { title: "Chiếc bóng co giãn", sections: [{ name: "Thử", lines: lines.map((text) => ({ text })) }] };
const answer = async () => {
  await go("inbox");
  await page.locator("textarea").fill(JSON.stringify(script));
  await click("Gửi câu trả lời");
  await page.getByText(/Đã gửi câu trả lời/).waitFor();
  await studio.jobs.idle();
};
try {
  const kit = defaultStyleKit();
  kit.visualRules = "Màu đất nung";
  kit.characters = [{ name: "An", description: "", look: "Áo xanh", voice: "speaker-2" }];
  const channel = studio.store.createChannel({ name: "Thử nghiệm", platform: "youtube", kit });
  const p = studio.store.createProject({ channelId: channel.id, title: "Bóng nắng", idea: "Bóng bút", targetSeconds: 18 });
  const project = "projects/" + p.id + "/";
  saveEditedScript(studio, p.id, script);
  saveEditedStoryboard(studio, p.id, { beats: lines.map((text, i) => ({
    text, sectionId: "s01", speaker: i === 4 ? "An" : "", visual: { kind: "image", query: "pencil shadow", description: "Bóng bút" },
  })) });
  const voices: string[] = [];
  studio.tools.tts.register({ id: "fixture", async synthesize({ voice, outBase }) {
    voices.push(voice);
    const file = outBase + ".wav";
    fs.writeFileSync(file, encodeWav(Float32Array.from({ length: 22050 }, (_, n) => 0.05 * Math.sin(n / 10)), 22050));
    return { voice, file, seconds: 1 };
  } });
  const run = await studio.jobs.wait(studio.jobs.start("assets", { projectId: p.id }).id);
  assert.equal(run.status, "done");
  assert.equal(voices[4], "speaker-2");
  for (const route of ["projects", "blueprints", "inbox", project + "brief", "channels"]) await go(route);
  await page.getByRole("button", { name: "Nghe thử", exact: true }).click();
  await page.locator("audio[controls]").first().waitFor();
  const provider = page.locator("select").filter({ has: page.locator('option[value="vbee"]') });
  await provider.selectOption("vbee");
  await page.getByRole("button", { name: /Nghe thử VBee/ }).waitFor();
  await provider.selectOption("vieneu");
  await page.getByRole("option", { name: /Phạm Tuyên/ }).first().waitFor({ state: "attached" });
  await provider.selectOption("");
  await page.locator("audio[controls]").first().waitFor();
  const image = { name: "fixture.png", mimeType: "image/png", buffer: await page.screenshot() };
  await page.locator("input[type=file]").setInputFiles(image);
  await page.getByAltText("Ảnh mẫu 1").waitFor();
  await post("Lưu kênh", "/channels/" + channel.id);
  await go(project + "assets");
  await page.locator("input[type=file]").last().setInputFiles(image);
  await page.getByText(/Tệp của bạn/).waitFor();
  await post("Tạo ảnh · manual", "/jobs");
  await go("inbox");
  await page.getByAltText("Khung hình tham chiếu").waitFor();
  const prompt = await page.locator("pre").innerText();
  assert.match(prompt, /Màu đất nung/);
  assert.match(prompt, /Áo xanh/);
  await page.locator("input[type=file]").setInputFiles(image);
  await click("Gửi ảnh");
  await page.getByText(/Đã gửi câu trả lời/).waitFor();
  await studio.jobs.idle();
  const assets = () => studio.store.latestArtifact<AssetPlan>(p.id, "assets")!.data;
  const generated = assets().beats[0]!.visual!;
  assert.equal(generated.generation?.references.length, 1);
  const trial = studio.jobs.start("replay", { runId: studio.store.runs({ skillId: "assets.illustrate" })[0]!.id });
  await page.reload();
  await page.locator("input[type=file]").setInputFiles(image);
  await click("Gửi ảnh");
  assert.equal((await studio.jobs.wait(trial.id)).status, "done");
  assert.equal(assets().beats[0]!.visual?.path, generated.path);
  assert.notEqual(studio.store.runs({ skillId: "assets.illustrate" })[0]!.output, generated.path);
  await go(project + "assets");
  await post("đổi hình", "/jobs");
  await studio.jobs.idle();
  assert.equal(assets().beats[0]!.visual?.path, generated.path);
  await go(project + "render");
  await page.getByText(/Biên tập ·/).first().click();
  await click("Xuống");
  await click("Bỏ cảnh");
  await page.getByLabel("Số giây b01").fill("0.6");
  await post("Tạo bản xem trước", "/jobs");
  await studio.jobs.idle();
  const timeline = studio.store.latestArtifact<Timeline>(p.id, "timeline")!.data;
  assert.equal(timeline.clips.length, 4);
  assert.equal(timeline.cut![0]!.holdSeconds, 0.6);
  await page.reload();
  await page.getByText(/Biên tập · 4/).first().waitFor();
  await post("Dựng bản cuối", "/jobs");
  await studio.jobs.idle();
  const render = studio.store.latestArtifact(p.id, "render")!;
  assert.ok(render?.findings.some((f) => f.code === "render.ok"), JSON.stringify(render?.findings));
  assert.deepEqual(studio.store.latestArtifact<Timeline>(p.id, "timeline")!.data.cut, timeline.cut);
  await page.getByText("Chuẩn bị xuất bản").click();
  await page.locator("video.result").evaluate((v: HTMLVideoElement) => { v.currentTime = 0.3; });
  await page.waitForFunction(() => (document.querySelector("video.result") as HTMLVideoElement)?.readyState >= 2);
  const cover = page.waitForEvent("download");
  await click("Tải ảnh bìa");
  assert.match((await cover).suggestedFilename(), /-bia.jpg$/);
  await go(project + "script");
  const line = page.locator("textarea.grow").nth(1);
  await line.fill(await line.inputValue() + " Thật đấy!");
  await post("Lưu bản sửa tay", "/script");
  await go(project + "storyboard");
  await click("gộp lên");
  await post("Lưu bản sửa tay", "/storyboard");
  assert.equal(studio.store.latestArtifact(p.id, "storyboard")!.version, 2);
  await go(project + "script");
  await post("Viết lại từ đầu", "/jobs");
  await answer();
  await go("prompts/script.write");
  const editor = page.locator("textarea.code");
  await editor.fill(await editor.inputValue() + "\nGiữ nguyên độ dài.");
  await post("Lưu thành phiên bản mới", "/skills/script.write");
  await post("Thử lại đầu vào gần nhất", "/jobs");
  await answer();
  await go("prompts/script.write");
  await page.locator("p.small button.link").filter({ hasText: /\d+:\d+/ }).first().click();
  const rating = page.waitForResponse((r) => r.url().endsWith("/rating"));
  await page.getByTitle("4 sao").click();
  await rating;
  assert.equal(studio.store.runs({ skillId: "script.write" })[0]?.rating, 4);
  await click("So sánh");
  await page.getByText("So sánh trên cùng đầu vào").waitFor();
  assert.equal(studio.store.latestArtifact(p.id, "script")!.version, 3);
  assert.deepEqual(errors, []);
  console.log("UI, manual inbox, images, editing, rendering and prompt replay passed.");
} finally {
  await browser.close();
  server.close();
  await studio.close();
  fs.rmSync(temp, { force: true, recursive: true });
}
