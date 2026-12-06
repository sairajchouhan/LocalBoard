/**
 * Bumps Localboard's version atomically across package.json, src-tauri/tauri.conf.json, and src-tauri/Cargo.toml.
 * Usage:
 *   bun run release 0.1.4
 *   bun run release v0.1.4
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const raw = process.argv[2]?.trim();
if (!raw) {
  console.error("Usage: bun run release <semver>  (e.g. bun run release 0.1.4)");
  process.exit(1);
}
const version = raw.replace(/^v/, "");
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error(`Invalid semver version "${raw}". Expected e.g. 0.1.4`);
  process.exit(1);
}

const pkgPath = path.resolve("package.json");
const tauriConfPath = path.resolve("src-tauri/tauri.conf.json");
const cargoPath = path.resolve("src-tauri/Cargo.toml");

function bumpJsonVersion(filePath: string) {
  const text = readFileSync(filePath, "utf8");
  const next = text.replace(/("version"\s*:\s*")[^"]+(")/, `$1${version}$2`);
  if (next === text) throw new Error(`Could not find "version" in ${filePath}`);
  writeFileSync(filePath, next);
}

function bumpCargoVersion(filePath: string) {
  const text = readFileSync(filePath, "utf8");
  const next = text.replace(/(^version\s*=\s*")[^"]+(")/m, `$1${version}$2`);
  if (next === text) throw new Error(`Could not find version in ${filePath}`);
  writeFileSync(filePath, next);
}

bumpJsonVersion(pkgPath);
bumpJsonVersion(tauriConfPath);
bumpCargoVersion(cargoPath);

console.log(`Updated version to ${version} in:`);
console.log(`  - package.json`);
console.log(`  - src-tauri/tauri.conf.json`);
console.log(`  - src-tauri/Cargo.toml`);
console.log("");
console.log("Next steps to publish:");
console.log(`  jj commit -m "Bump version to ${version}" && jj bookmark set main -r @- && jj git push -b main`);
console.log(`  git tag v${version} main && git push origin v${version}`);
