import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { loadConfig } from "@studio/core";

const config = loadConfig();
const cwd = path.join(config.dataDir, "vieneu");
fs.mkdirSync(cwd, { recursive: true });
const python = process.platform === "win32" ? "venv/Scripts/python.exe" : "venv/bin/python";
const env = { ...process.env, HF_HOME: path.join(cwd, "hf"), HF_HUB_DISABLE_XET: "1", HF_HUB_DISABLE_TELEMETRY: "1" };
const run = (bin: string, ...args: string[]) => execFileSync(bin, args, { cwd, env, stdio: "inherit" });
if (!fs.existsSync(path.join(cwd, python))) run("uv", "venv", "--python", "3.12", "venv");
run("uv", "pip", "install", "--python", python, "vieneu==3.9.2", "numba>=0.61");
run(path.join(cwd, python), path.join(config.root, "scripts/vieneu_worker.py"), "--setup");
