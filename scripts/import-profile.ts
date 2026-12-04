import { Database } from "bun:sqlite";
import { constants } from "node:fs";
import { chmod, copyFile, mkdir, mkdtemp, rename, rm, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { resolveInstancePaths } from "../src/cli/env";
import { credentialsPath } from "../src/server/instance-files";

const [source, name, home] = Bun.argv.slice(2);
if (!source || !name) {
  console.error("Usage: bun run profile:import <old profile directory> <profile name> [app home]");
  process.exit(1);
}

const label = name.trim();
const id = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
if (!/^[a-z0-9][a-z0-9-]{0,59}$/.test(id) || label.length > 80 || id === "default") {
  console.error("Choose a profile name with letters or numbers other than Default.");
  process.exit(1);
}

const oldHome = resolve(source);
const appHome = resolveInstancePaths({ home }).instanceDir;
const profiles = join(appHome, "profiles");
const destination = join(profiles, id);
const exists = (path: string) => stat(path, { throwIfNoEntry: false }).then(Boolean);
if (await exists(destination)) {
  console.error("That profile already exists. Choose a different name.");
  process.exit(1);
}

const oldSettings: unknown = await Bun.file(join(oldHome, "settings.json")).json();
if (!oldSettings || typeof oldSettings !== "object" || !("site" in oldSettings)) {
  console.error("This profile needs saved Jira settings before it can be imported.");
  process.exit(1);
}
const credentialSource = credentialsPath(oldHome);
if (!(await exists(credentialSource))) {
  console.error("This profile needs saved Jira credentials before it can be imported.");
  process.exit(1);
}

await mkdir(profiles, { recursive: true, mode: 0o700 });
const staging = await mkdtemp(join(profiles, ".import-"));
try {
  const credentialTarget = join(staging, "credentials.env");
  await Bun.write(credentialTarget, "");
  await chmod(credentialTarget, 0o600);
  await copyFile(credentialSource, credentialTarget, constants.COPYFILE_FICLONE);
  await Bun.write(join(staging, "settings.json"), JSON.stringify({ ...oldSettings, name: label }, null, 2) + "\n");

  for (const file of ["cache.db", "user.db"]) {
    const input = join(oldHome, file);
    if (!(await exists(input))) continue;
    using database = new Database(input, { readonly: true, create: false });
    database.run("VACUUM INTO ?", [join(staging, file)]);
  }

  if (await exists(destination)) throw new Error("That profile already exists.");
  await rename(staging, destination);
  console.log(`Imported ${label}. Open Localboard and select it from the profile switcher after restarting the app server.`);
} finally {
  await rm(staging, { recursive: true, force: true });
}
