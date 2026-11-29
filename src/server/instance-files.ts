import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

const INSTANCE_NAME_RE = /^\w[\w.-]*$/;

/** Valid named instance identifier (letters, digits, ".", "-" and "_"; no path separators or leading dots). */
export function isValidInstanceName(name: string): boolean {
  return INSTANCE_NAME_RE.test(name);
}

/** Resolves a repo-script instance target: a path containing `/` resolves directly; otherwise `instances/<name>`. */
export function repoInstanceHome(repoRoot: string, target: string): string {
  if (target.includes("/")) return resolve(target);
  if (!isValidInstanceName(target)) {
    throw new Error(`"${target}" isn't an instance name: use letters, digits, ".", "-" and "_".`);
  }
  return join(repoRoot, "instances", target);
}

/** Existing credentials.env wins. Keep an existing legacy .env, or choose credentials.env for a new instance. */
export function credentialsPath(home: string): string {
  const preferred = join(home, "credentials.env");
  if (existsSync(preferred)) return preferred;
  const legacy = join(home, ".env");
  return existsSync(legacy) ? legacy : preferred;
}
