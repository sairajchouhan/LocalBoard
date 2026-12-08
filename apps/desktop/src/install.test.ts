import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appRootIdentity } from "@localboard/contracts/app-root";
import { parseDesktopActivationRequest, resolveDesktopActivationAddress } from "@localboard/contracts/desktop-activation";
import { startActivationServer } from "./activation";
import { CLI_SHIM_MARKER, createCliCommand, mergePath, renderCliShim } from "./cli-command";

const scratch: string[] = [];
const tempDir = () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "lb-desk-")));
  scratch.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setup(options: { path?: (home: string) => string } = {}) {
  const dir = tempDir();
  const homeDir = join(dir, "home");
  const appRoot = join(dir, "root");
  const stateDir = join(dir, "user-data");
  const executable = join(dir, "LocalBoard.app", "Contents", "Resources", "localboard");
  mkdirSync(join(executable, ".."), { recursive: true });
  writeFileSync(executable, "#!/bin/sh\necho bundled \"$@\"\n", { mode: 0o755 });
  for (const folder of [homeDir, appRoot, stateDir]) mkdirSync(folder, { recursive: true });
  const path = options.path?.(homeDir) ?? `${join(homeDir, ".local", "bin")}:/usr/bin:/bin`;
  const make = () => createCliCommand({ homeDir, appRoot, stateDir, executable, path: () => path, log: () => {} });
  return { dir, homeDir, appRoot, stateDir, executable, make };
}

describe("desktop CLI shim", () => {
  test("the launcher runs the bundled CLI and embeds only an explicit home", () => {
    const plain = renderCliShim({ executable: "/Applications/Local'Board.app/Contents/Resources/localboard" });
    expect(plain).toContain(`# ${CLI_SHIM_MARKER}`);
    expect(plain).toContain(`app='/Applications/Local'"'"'Board.app/Contents/Resources/localboard'`);
    expect(plain).not.toContain("LOCALBOARD_HOME");
    expect(renderCliShim({ executable: "/x", home: "/tmp/h" })).toContain('export LOCALBOARD_HOME="${LOCALBOARD_HOME:-$home}"');
  });

  test("a fresh first launch links ~/.local/bin/localboard to the launcher, once", () => {
    const env = setup();
    const result = env.make().installOnFirstLaunch();
    const link = join(env.homeDir, ".local", "bin", "localboard");
    expect(result).toBe(`installed at ${link}`);
    expect(readlinkSync(link)).toBe(join(env.appRoot, "bin", "localboard"));
    expect(statSync(link).mode & 0o777).toBe(0o755);
    const run = Bun.spawnSync([link, "status"]);
    expect(run.stdout.toString()).toBe("bundled status\n");
    expect(env.make().state()).toMatchObject({ installedPath: link, onPath: true });
    // Removed by the user (or Settings): a later launch never brings it back.
    rmSync(link);
    expect(env.make().installOnFirstLaunch()).toBe("already handled");
    expect(existsSync(link)).toBe(false);
  });

  test("an existing localboard is left alone, even off PATH", () => {
    const env = setup();
    const bin = join(env.homeDir, "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "localboard"), "#!/bin/sh\necho installer\n", { mode: 0o755 });
    expect(env.make().installOnFirstLaunch()).toBe(`left the existing command at ${join(bin, "localboard")}`);
    expect(readFileSync(join(bin, "localboard"), "utf8")).toBe("#!/bin/sh\necho installer\n");
    expect(existsSync(join(env.homeDir, ".local", "bin", "localboard"))).toBe(false);
  });

  test("another localboard first on PATH blocks install; a reused install is not fresh", () => {
    const env = setup({ path: (home) => `/opt/other:${join(home, ".local", "bin")}` });
    mkdirSync(join(env.dir, "other"));
    const other = join(env.dir, "other", "localboard");
    writeFileSync(other, "#!/bin/sh\n", { mode: 0o755 });
    const blocked = setup({ path: () => `${join(env.dir, "other")}:/usr/bin` });
    expect(() => blocked.make().install()).toThrow(/runs first/);
    const used = setup();
    writeFileSync(join(used.stateDir, "window-state.json"), "{}");
    expect(used.make().installOnFirstLaunch()).toBe("left to the user on an existing install");
  });

  test("uninstall removes only this app's links and remembers it", () => {
    const env = setup();
    const command = env.make();
    command.install();
    const link = join(env.homeDir, ".local", "bin", "localboard");
    const foreign = join(env.homeDir, "bin", "localboard");
    mkdirSync(join(env.homeDir, "bin"));
    symlinkSync("/usr/bin/true", foreign);
    command.uninstall();
    expect(existsSync(link)).toBe(false);
    expect(lstatSync(foreign).isSymbolicLink()).toBe(true);
    expect(existsSync(join(env.stateDir, "cli-command-first-launch"))).toBe(true);
  });

  test("a launcher the app did not write is never replaced", () => {
    const env = setup();
    mkdirSync(join(env.appRoot, "bin"));
    writeFileSync(join(env.appRoot, "bin", "localboard"), "#!/bin/sh\necho mine\n");
    expect(() => env.make().install()).toThrow(/did not write it/);
  });

  test("login-shell PATH comes first, relative entries are dropped", () => {
    expect(mergePath("/opt/homebrew/bin:/usr/bin", "/usr/bin:/bin:relative")).toBe("/opt/homebrew/bin:/usr/bin:/bin");
  });
});

describe("desktop activation socket", () => {
  test("the address is per app root and fits the socket path limit", () => {
    const root = tempDir();
    const other = tempDir();
    const a = resolveDesktopActivationAddress({ appRoot: root, tempDir: "/var/folders/xx/T", userId: 501, platform: "darwin" });
    expect(a.directory).toBe("/var/folders/xx/T/localboard-501");
    expect(a.address).toBe(join(a.directory, `${appRootIdentity(root).slice(0, 24)}.sock`));
    expect(resolveDesktopActivationAddress({ appRoot: other, tempDir: "/var/folders/xx/T", userId: 501, platform: "darwin" }).address).not.toBe(a.address);
    const long = resolveDesktopActivationAddress({ appRoot: root, tempDir: `/${"x".repeat(90)}`, userId: 501, platform: "darwin" });
    expect(long.directory).toBe("/tmp/localboard-501");
  });

  test("requests are validated", () => {
    const id = "a".repeat(64);
    expect(parseDesktopActivationRequest({ version: 1, requestId: "r", type: "activate", appRootId: id, route: "/p/personal" })).toBeTruthy();
    expect(parseDesktopActivationRequest({ version: 1, requestId: "r", type: "activate", appRootId: id, route: "//evil.example" })).toBeUndefined();
    expect(parseDesktopActivationRequest({ version: 1, requestId: "r", type: "activate", appRootId: "x" })).toBeUndefined();
    expect(parseDesktopActivationRequest({ version: 2, requestId: "r", type: "activate", appRootId: id })).toBeUndefined();
  });

  test("the server answers on a private 0600 socket and removes it on close", async () => {
    const root = tempDir();
    const dir = join(tempDir(), "s");
    const address = { address: join(dir, "a.sock"), directory: dir };
    const seen: string[] = [];
    const server = await startActivationServer({
      address,
      userId: process.getuid!(),
      handle: (request) => {
        seen.push(request.appRootId);
        return { version: 1, requestId: request.requestId, ok: true };
      },
      onError: () => {},
    });
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(statSync(address.address).mode & 0o777).toBe(0o600);
    const ask = (line: string) => new Promise<string>((resolve, reject) => {
      const socket = createConnection(address.address);
      let data = "";
      socket.setEncoding("utf8");
      socket.on("connect", () => socket.write(line));
      socket.on("data", (chunk: string) => (data += chunk));
      socket.on("end", () => resolve(data));
      socket.on("error", reject);
    });
    const ok = JSON.parse(await ask(`${JSON.stringify({ version: 1, requestId: "r1", type: "activate", appRootId: appRootIdentity(root) })}\n`));
    expect(ok).toEqual({ version: 1, requestId: "r1", ok: true });
    const bad = JSON.parse(await ask("not json\n"));
    expect(bad).toMatchObject({ ok: false, code: "invalid-request" });
    expect(seen).toEqual([appRootIdentity(root)]);
    await server.close();
    expect(existsSync(address.address)).toBe(false);
  });
});
