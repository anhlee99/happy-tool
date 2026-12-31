// Writes the whole source of the project into five Markdown files under
// docs/rebuild/, then packs the source tree and the five documents into a single archive.
// Run: node scripts/export-rebuild.mjs
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "docs", "rebuild");

/** Files that are generated, or that an install recreates. */
const SKIP = [/^package-lock\.json$/, /^docs\/rebuild\//, /^docs\/rebuild\.zip$/];

const PARTS = [
  { file: "01-goc-va-prompt.md", title: "Phần 1/5: File gốc, script, prompt (skills) và ví dụ", match: (p) => !/^(packages|apps)\//.test(p) },
  { file: "02-core-domain-db.md", title: "Phần 2/5: @studio/core: cấu hình, domain, tiện ích, cơ sở dữ liệu", match: (p) => /^packages\/core\/(package\.json|tsconfig\.json|src\/(config\.ts|index\.ts|storage\.ts|studio\.ts|domain\/|util\/|db\/))/.test(p) },
  { file: "03-core-llm-pipeline.md", title: "Phần 3/5: @studio/core: LLM, skills, hợp đồng công cụ, pipeline", match: (p) => /^packages\/core\/src\/(llm|skills|tools|pipeline|services)\//.test(p) },
  { file: "04-tools-renderer.md", title: "Phần 4/5: @studio/tools và @studio/renderer", match: (p) => /^packages\/(tools|renderer)\//.test(p) },
  { file: "05-server-web.md", title: "Phần 5/5: apps/server và apps/web", match: (p) => /^apps\//.test(p) },
];

const LANGUAGES = { ".ts": "ts", ".tsx": "tsx", ".mjs": "js", ".json": "json", ".css": "css", ".html": "html", ".md": "markdown", ".txt": "text" };

const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8" })
  .split("\n").map((line) => line.trim()).filter(Boolean)
  .filter((file) => /^(apps|packages|scripts|skills|examples)\//.test(file) || [".env.example", ".gitignore", ".gitattributes", "README.md", "docs/HUONG-DAN.md", "package.json", "tsconfig.base.json"].includes(file))
  .filter((file) => fs.existsSync(path.join(root, file)) && !SKIP.some((pattern) => pattern.test(file)))
  .sort();

const INTRO = `Tài liệu này là một trong 5 phần chứa TOÀN BỘ mã nguồn của Happy Studio v2.

Cách tạo lại dự án:
1. Với mỗi mục "## \`đường/dẫn\`" trong cả 5 phần, tạo file đúng đường dẫn đó (tính từ thư mục gốc của dự án) với đúng nội dung trong khối mã ngay bên dưới. Chép nguyên văn, kể cả tiếng Việt có dấu, lưu UTF-8, xuống dòng LF.
2. Khối mã được rào bằng số dấu \` nhiều hơn mọi chuỗi \` bên trong nội dung, nên nội dung file kết thúc ở hàng rào đóng có cùng độ dài với hàng rào mở.
3. Dùng Node.js 22.19 trở lên. Nếu đã giải nén ZIP, mã nguồn có sẵn và bạn có thể chạy \`npm ci\`. Nếu chỉ có năm tệp Markdown, chạy \`npm install\` để tạo lại tệp khóa phụ thuộc.
4. Kiểm tra: \`npm run typecheck\` và \`npm test\` phải đạt.
5. Chạy: \`npm run start\` rồi mở http://127.0.0.1:8787. Xem README.md (ở phần 1) để biết cách dùng.

Không cần tạo: \`node_modules/\`, \`dist/\`, \`.cache/\`, \`data/\`, \`workspace/\`. Chúng được sinh ra khi cài đặt và khi chạy.
`;

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
const assigned = new Set();
for (const part of PARTS) {
  const own = files.filter((file) => !assigned.has(file) && part.match(file));
  own.forEach((file) => assigned.add(file));
  const chunks = [`# Happy Studio v2 — ${part.title}\n`, INTRO, `## Danh sách file trong phần này\n\n${own.map((file) => `- \`${file}\``).join("\n")}\n`];
  for (const file of own) {
    const content = fs.readFileSync(path.join(root, file), "utf8").replace(/\r\n/g, "\n");
    const longest = Math.max(2, ...(content.match(/`+/g) ?? []).map((run) => run.length));
    const fence = "`".repeat(longest + 1);
    const language = LANGUAGES[path.extname(file)] ?? "text";
    chunks.push(`## \`${file}\`\n\n${fence}${language}\n${content}${content.endsWith("\n") ? "" : "\n"}${fence}\n`);
  }
  fs.writeFileSync(path.join(outDir, part.file), chunks.join("\n"), "utf8");
  console.log(`${part.file}: ${own.length} file, ${Math.round(fs.statSync(path.join(outDir, part.file)).size / 1024)} KB`);
}
const missed = files.filter((file) => !assigned.has(file));
if (missed.length) throw new Error(`Chưa xếp vào phần nào: ${missed.join(", ")}`);
console.log(`Tổng: ${files.length} file.`);

// Keep the dependency lock outside Markdown so a restored tree can use npm ci.
const archive = "docs/rebuild.zip";
const contents = [...PARTS.map((part) => "docs/rebuild/" + part.file), ...files, "package-lock.json"];
if (process.platform === "win32") {
  execFileSync("tar.exe", ["-a", "-cf", archive, ...contents], { cwd: root });
} else {
  execFileSync("zip", ["-q", "-FS", archive, ...contents], { cwd: root });
}
