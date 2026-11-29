// Downloads the perception-lab models (pinned URLs) and copies the MediaPipe wasm
// runtime into kiosk/lab-public/. Usage: node scripts/fetch-models.mjs [--update-lock]
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const lockPath = join(root, "models.lock.json");
const modelsDir = join(root, "lab-public", "models");
const wasmDir = join(root, "lab-public", "mediapipe", "wasm");
const updateLock = process.argv.includes("--update-lock");

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const lock = JSON.parse(readFileSync(lockPath, "utf8"));
mkdirSync(modelsDir, { recursive: true });

let failed = false;
for (const f of lock.files) {
  const dest = join(modelsDir, f.name);
  if (!updateLock && f.sha256 && existsSync(dest) && sha256(readFileSync(dest)) === f.sha256) {
    console.log(`ok       ${f.name} (already present)`);
    continue;
  }
  console.log(`download ${f.name} ...`);
  const res = await fetch(f.url);
  if (!res.ok) {
    console.error(`FAIL     ${f.name}: HTTP ${res.status}`);
    failed = true;
    continue;
  }
  const buf = Buffer.from(await res.arrayBuffer());
  const hash = sha256(buf);
  if (updateLock) {
    f.bytes = buf.length;
    f.sha256 = hash;
    console.log(`lock     ${f.name} ${buf.length} bytes sha256=${hash}`);
  } else if (!f.sha256 || hash !== f.sha256) {
    console.error(`FAIL     ${f.name}: sha256 mismatch (expected ${f.sha256 || "<empty, run --update-lock>"}, got ${hash})`);
    failed = true;
    continue;
  }
  writeFileSync(dest, buf);
}

if (updateLock && !failed) {
  writeFileSync(lockPath, JSON.stringify(lock, null, 2) + "\n");
  console.log("models.lock.json updated");
}

// Copy wasm runtime; the package may be hoisted to the repo root node_modules.
let src = null;
for (let dir = root; ; dir = dirname(dir)) {
  const cand = join(dir, "node_modules", "@mediapipe", "tasks-vision", "wasm");
  if (existsSync(cand)) { src = cand; break; }
  if (dirname(dir) === dir) break;
}
if (!src) {
  console.error("@mediapipe/tasks-vision not installed; run npm install first.");
  process.exit(1);
}
mkdirSync(wasmDir, { recursive: true });
cpSync(src, wasmDir, { recursive: true });
console.log(`copied wasm from ${src}`);

if (failed) {
  console.error("Some models failed. See messages above.");
  process.exit(1);
}
