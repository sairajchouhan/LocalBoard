import { join, resolve } from "node:path";

const INSTANCE_NAME_RE = /^\w[\w.-]*$/;

export function isValidInstanceName(name: string): boolean {
  return INSTANCE_NAME_RE.test(name);
}

export function repoInstanceHome(repoRoot: string, target: string): string {
  if (target.includes("/")) return resolve(target);
  if (!isValidInstanceName(target)) {
    throw new Error(`"${target}" isn't an instance name: use letters, digits, ".", "-" and "_".`);
  }
  return join(repoRoot, "instances", target);
}

/** A profile's durable folder (settings, user.db) and rebuildable cache folder. `default` is the app root itself. */
export function profileDirectories(dataRoot: string, cacheRoot: string, id: string) {
  return id === "default"
    ? { dataDir: dataRoot, cacheDir: cacheRoot }
    : { dataDir: join(dataRoot, "profiles", id), cacheDir: join(cacheRoot, "profiles", id) };
}
