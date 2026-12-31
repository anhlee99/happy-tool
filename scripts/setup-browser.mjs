// Downloads Chrome's headless shell into data/browsers. Rendering works without
// it (an installed Chrome or Edge is used), but measured about 2.5x slower.
//
// The file comes from Playwright's download server, which is reachable on
// networks that block Google's and Remotion's.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const target = path.join(root, "data", "browsers");
fs.mkdirSync(target, { recursive: true });

const result = spawnSync(process.execPath, [path.join(root, "node_modules/playwright-core/cli.js"), "install", "chromium-headless-shell"], {
  stdio: "inherit",
  env: {
    ...process.env,
    PLAYWRIGHT_BROWSERS_PATH: target,
    // Trust the operating system's certificates, for networks that re-sign HTTPS.
    NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --use-system-ca`.trim(),
  },
});
if (result.status !== 0) {
  console.error("\nKhông tải được headless shell. Chương trình vẫn dựng được video bằng Chrome hoặc Edge đã cài, chỉ chậm hơn.");
  process.exit(result.status ?? 1);
}
console.log(`\nĐã cài headless shell vào ${target}. Lần dựng video tiếp theo sẽ tự dùng nó.`);
