// Builds dist/TempBox.exe: esbuild bundles the server + web assets into one CJS file,
// then Node's built-in SEA builder fuses that file with the running node.exe.
// Requires Node 26+ (for `node --build-sea`) and `npm install` (for esbuild).
import { spawnSync } from "node:child_process";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BUILD_DIR = path.join(ROOT, "build");
const DIST_DIR = path.join(ROOT, "dist");
const OUT_EXE = path.join(DIST_DIR, "TempBox.exe");
const BUNDLE = path.join(BUILD_DIR, "tempbox.cjs");

await rm(BUILD_DIR, { recursive: true, force: true });
await mkdir(BUILD_DIR, { recursive: true });
await mkdir(DIST_DIR, { recursive: true });

console.log("1/3 Bundling server and web assets…");
await build({
  absWorkingDir: ROOT,
  entryPoints: ["scripts/sea-entry.mjs"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  outfile: BUNDLE,
  loader: { ".html": "text", ".css": "text", ".js": "text" },
  logLevel: "warning",
});

console.log("2/3 Building the single executable with Node's SEA builder…");
const configPath = path.join(BUILD_DIR, "sea-config.json");
await writeFile(
  configPath,
  JSON.stringify({ main: BUNDLE, output: OUT_EXE, disableExperimentalSEAWarning: true }, null, 2),
);
const built = spawnSync(process.execPath, ["--build-sea", configPath], { stdio: "inherit" });
if (built.error) throw built.error;
if (built.status !== 0) process.exit(built.status ?? 1);

const { size } = await stat(OUT_EXE);
console.log(`3/3 Done: ${path.relative(ROOT, OUT_EXE)} (${(size / 1024 / 1024).toFixed(1)} MB)`);
