/**
 * `bun scripts/package.ts [--test] [--out <dir>] [--skip-sidecar]`: an unpacked macOS arm64 LocalBoard.app from
 * electron-builder.yml. Like T3's staged production tree, the app is staged outside the workspace with only the bundled
 * shell and the server binary, so no workspace node_modules reach the package. `--test` builds the fail-closed test
 * flavour (apps/desktop/src/main.ts) under its own bundle id and without URL types in Info.plist, so launching it never
 * registers an OS link handler.
 */
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { build, Platform, type Configuration } from "electron-builder";
import { buildDesktopShell, type DesktopFlavor } from "./build";
import { ensureElectron } from "./electron";

const desktop = resolve(import.meta.dir, "..");
const repo = resolve(desktop, "../..");

export async function packageDesktop(options: { flavor: DesktopFlavor; output: string; sidecar: boolean }): Promise<string> {
  const dist = join(desktop, "dist");
  const sidecar = join(dist, "resources", "localboard");
  await buildDesktopShell(dist, options.flavor);
  if (options.sidecar) {
    const flavorArgs = options.flavor === "test" ? ["--test"] : [];
    const compile = Bun.spawn([process.execPath, "scripts/build-binary.ts", "--out", sidecar, ...flavorArgs], { cwd: repo, stdout: "inherit", stderr: "inherit" });
    if (await compile.exited !== 0) throw new Error("The LocalBoard server binary did not build.");
  }
  const test = options.flavor === "test";
  const productName = test ? "LocalBoard Test" : "LocalBoard";
  const manifest = JSON.parse(readFileSync(join(repo, "package.json"), "utf8")) as { version: string; description: string; license: string };
  const stage = mkdtempSync(join(realpathSync(tmpdir()), "localboard-package-"));
  try {
    mkdirSync(join(stage, "dist", "resources"), { recursive: true });
    for (const file of ["main.cjs", "preload.cjs", "resources/localboard"]) copyFileSync(join(dist, file), join(stage, "dist", file));
    writeFileSync(join(stage, "package.json"), JSON.stringify({
      name: "localboard-desktop", productName, version: manifest.version, description: manifest.description,
      license: manifest.license, author: "LocalBoard", main: "dist/main.cjs",
    }, null, 2));
    const base = Bun.YAML.parse(readFileSync(join(desktop, "electron-builder.yml"), "utf8")) as Configuration;
    const electron = await ensureElectron();
    const config: Configuration = {
      ...base,
      ...(test ? { appId: `${base.appId}.test`, productName, protocols: undefined } : {}),
      // Package the Electron already downloaded for development instead of fetching another copy.
      electronDist: resolve(dirname(electron), "../../.."),
      electronVersion: (JSON.parse(readFileSync(join(desktop, "package.json"), "utf8")) as { devDependencies: { electron: string } }).devDependencies.electron,
      directories: { output: options.output },
    };
    // A config file path (not an object) stops electron-builder merging in the auto-discovered electron-builder.yml.
    writeFileSync(join(stage, "electron-builder.json"), JSON.stringify(config, null, 2));
    process.env.CSC_IDENTITY_AUTO_DISCOVERY = "false";
    await build({ projectDir: stage, config: join(stage, "electron-builder.json"), targets: Platform.MAC.createTarget("dir"), publish: "never" });
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
  const app = join(options.output, "mac-arm64", `${productName}.app`);
  const sign = Bun.spawnSync(["codesign", "--force", "--deep", "--sign", "-", app], { stdout: "inherit", stderr: "inherit" });
  if (sign.exitCode !== 0) throw new Error("Ad-hoc signing failed.");
  return app;
}

if (import.meta.main) {
  const outIndex = process.argv.indexOf("--out");
  const output = outIndex > 0 ? resolve(process.argv[outIndex + 1]!) : join(desktop, "release");
  const app = await packageDesktop({
    flavor: process.argv.includes("--test") ? "test" : "release",
    output,
    sidecar: !process.argv.includes("--skip-sidecar"),
  });
  console.log(app);
}
