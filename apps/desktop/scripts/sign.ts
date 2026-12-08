/**
 * Ad-hoc macOS signing for local builds (no Developer ID yet), run by electron-builder's afterPack so the DMG and ZIP carry
 * a signed app. The Bun sidecar in Contents/Resources is not a nested-code location `--deep` walks, so it is signed first,
 * on its own, then sealed into the bundle's signature as a resource.
 */
import { join } from "node:path";
import type { AfterPackContext } from "electron-builder";

const SIDECAR_IDENTIFIER = "com.localboard.app.server";

function codesign(args: string[]): string {
  const run = Bun.spawnSync(["codesign", ...args], { stdout: "pipe", stderr: "pipe" });
  const output = `${run.stdout.toString()}${run.stderr.toString()}`.trim();
  if (run.exitCode !== 0) throw new Error(`codesign ${args.join(" ")} failed:\n${output}`);
  return output;
}

export const sidecarPath = (app: string) => join(app, "Contents", "Resources", "localboard");

export function signAdHoc(app: string): void {
  codesign(["--force", "--sign", "-", "--identifier", SIDECAR_IDENTIFIER, sidecarPath(app)]);
  codesign(["--force", "--deep", "--sign", "-", app]);
}

/** `codesign --verify --deep --strict` on the bundle and the sidecar; returns each one's signature kind for reports. */
export function verifySignatures(app: string): { app: string; sidecar: string } {
  const kind = (path: string) => {
    codesign(["--verify", "--deep", "--strict", "--verbose=2", path]);
    const details = codesign(["--display", "--verbose=2", path]);
    const signature = /^Signature=(.+)$/m.exec(details)?.[1] ?? /^Authority=(.+)$/m.exec(details)?.[1] ?? "unknown";
    return `${/^Identifier=(.+)$/m.exec(details)?.[1] ?? "?"} (${signature})`;
  };
  return { app: kind(app), sidecar: kind(sidecarPath(app)) };
}

export default function afterPack(context: AfterPackContext): void {
  if (context.electronPlatformName !== "darwin") return;
  signAdHoc(join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`));
}
