// Build @fitfirst/types twice: CommonJS for the backend (tsc, `require`) and
// ES modules for the Vite apps. Each output folder gets a one-line
// package.json so Node reads its `.js` files the right way.
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const tsc = createRequire(import.meta.url).resolve("typescript/bin/tsc");

rmSync(join(root, "dist"), { recursive: true, force: true });
for (const [config, type] of [["tsconfig.cjs.json", "commonjs"], ["tsconfig.esm.json", "module"]]) {
  execFileSync(process.execPath, [tsc, "-p", join(root, config)], { stdio: "inherit" });
  const out = join(root, "dist", type === "commonjs" ? "cjs" : "esm");
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "package.json"), JSON.stringify({ type }) + "\n");
}
