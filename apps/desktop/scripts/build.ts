import { join, resolve } from "node:path";

const desktop = resolve(import.meta.dir, "..");
const repo = resolve(desktop, "../..");

export type DesktopFlavor = "release" | "test";

/** `test` bakes in a shell that refuses to run without a disposable home, user data and port (apps/desktop/src/main.ts). */
export async function buildDesktopShell(outdir: string, flavor: DesktopFlavor = "release"): Promise<void> {
  const result = await Bun.build({
    entrypoints: ["main.ts", "preload.ts"].map((file) => join(desktop, "src", file)),
    outdir,
    naming: "[name].cjs",
    target: "node",
    format: "cjs",
    external: ["electron"],
    define: { "process.env.LOCALBOARD_DESKTOP_FLAVOR": JSON.stringify(flavor) },
  });
  if (!result.success) throw new Error(result.logs.map(String).join("\n"));
}

if (import.meta.main) {
  const flavor: DesktopFlavor = process.argv.includes("--test") ? "test" : "release";
  const outdir = join(desktop, "dist");
  await buildDesktopShell(outdir, flavor);
  const sidecar = join(outdir, "resources", process.platform === "win32" ? "localboard.exe" : "localboard");
  const build = Bun.spawn([process.execPath, "scripts/build-binary.ts", "--out", sidecar, ...(flavor === "test" ? ["--test"] : [])], {
    cwd: repo, stdout: "inherit", stderr: "inherit",
  });
  if (await build.exited !== 0) process.exitCode = 1;
}
