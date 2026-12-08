import { join, resolve } from "node:path";

const desktop = resolve(import.meta.dir, "..");
const repo = resolve(desktop, "../..");

export async function buildDesktopShell(outdir: string): Promise<void> {
  const result = await Bun.build({
    entrypoints: ["main.ts", "preload.ts"].map((file) => join(desktop, "src", file)),
    outdir,
    naming: "[name].cjs",
    target: "node",
    format: "cjs",
    external: ["electron"],
  });
  if (!result.success) throw new Error(result.logs.map(String).join("\n"));
}

if (import.meta.main) {
  const outdir = join(desktop, "dist");
  await buildDesktopShell(outdir);
  const sidecar = join(outdir, "resources", process.platform === "win32" ? "localboard.exe" : "localboard");
  const build = Bun.spawn([process.execPath, "scripts/build-binary.ts", "--out", sidecar], {
    cwd: repo, stdout: "inherit", stderr: "inherit",
  });
  if (await build.exited !== 0) process.exitCode = 1;
}
