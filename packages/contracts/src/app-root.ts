import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";

/** Identifies an existing app root, including when opened through a symlink. */
export function appRootIdentity(appRoot: string): string {
  return createHash("sha256").update(realpathSync.native(appRoot)).digest("hex");
}
