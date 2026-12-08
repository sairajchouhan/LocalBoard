import { access, constants, readFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";

const packageDirectory = dirname(Bun.resolveSync("electron", import.meta.dir));

async function installedElectron() {
  try {
    const name = (await readFile(join(packageDirectory, "path.txt"), "utf8")).trim();
    const executable = join(packageDirectory, "dist", name);
    if (!name || !(await stat(executable)).isFile()) return;
    await access(executable, constants.X_OK);
    return executable;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return;
    throw error;
  }
}

export async function ensureElectron(): Promise<string> {
  const current = await installedElectron();
  if (current) return current;
  const install = Bun.spawn([process.execPath, "--no-env-file", join(packageDirectory, "install.js")], {
    stdout: "inherit", stderr: "inherit",
  });
  if (await install.exited !== 0) throw new Error("Electron download failed.");
  const executable = await installedElectron();
  if (!executable) throw new Error("Electron download did not install an executable.");
  return executable;
}

if (import.meta.main) console.log(await ensureElectron());
