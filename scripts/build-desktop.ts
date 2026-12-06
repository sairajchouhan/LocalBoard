/**
 * Builds the Localboard macOS desktop app (Tauri v2 wrapping the compiled Bun `localboard` sidecar).
 * Usage:
 *   bun scripts/build-desktop.ts          # compile sidecar + build Localboard.app & .dmg
 *   bun scripts/build-desktop.ts --dev    # compile sidecar + launch Tauri dev window
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";

const dev = process.argv.includes("--dev");
const devApp = process.argv.includes("--dev-app");
const withDmg = process.argv.includes("--dmg");
const skipSidecar = process.argv.includes("--skip-sidecar");

function rustHostTriple(): string {
  const out = execFileSync("rustc", ["-vV"], { encoding: "utf8" });
  const match = out.match(/^host:\s*(.+)$/m);
  if (!match) throw new Error("Could not determine Rust host target triple from `rustc -vV`.");
  return match[1]!.trim();
}

const triple = rustHostTriple();
const sidecarPath = path.resolve("src-tauri/binaries", `localboard-${triple}`);

if (!skipSidecar) {
  mkdirSync(path.dirname(sidecarPath), { recursive: true });
  console.log(`Building sidecar binary -> ${path.relative(process.cwd(), sidecarPath)}`);
  const sidecar = spawnSync("bun", ["scripts/build-binary.ts", "--out", sidecarPath], {
    stdio: "inherit",
  });
  if (sidecar.status !== 0) process.exit(sidecar.status ?? 1);
}

const tauriArgs = dev
  ? ["tauri", "dev", "--config", "src-tauri/tauri.dev.conf.json"]
  : [
      "tauri",
      "build",
      ...(devApp ? ["--config", "src-tauri/tauri.dev.conf.json"] : []),
      "--bundles",
      withDmg ? "app,dmg" : "app",
    ];
console.log(`Running bunx ${tauriArgs.join(" ")}...`);
const tauri = spawnSync("bunx", tauriArgs, {
  stdio: "inherit",
  env: { ...process.env, ...(!dev && process.platform === "darwin" && !process.env.APPLE_SIGNING_IDENTITY
    ? { APPLE_SIGNING_IDENTITY: "-" } : {}) },
});
if (tauri.status !== 0) process.exit(tauri.status ?? 1);
if (!dev && process.platform === "darwin") {
  const bundleName = devApp ? "Localboard Dev.app" : "Localboard.app";
  const app = path.resolve(process.env.CARGO_TARGET_DIR || "src-tauri/target", `release/bundle/macos/${bundleName}`);
  const signature = spawnSync("codesign", ["--verify", "--deep", "--strict", app], { stdio: "inherit" });
  if (signature.status !== 0) process.exit(signature.status ?? 1);
}
process.exit(0);
