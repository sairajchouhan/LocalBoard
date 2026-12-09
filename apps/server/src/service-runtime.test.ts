import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installService, removeOrphanService, uninstallService } from "./service-install";
import { currentRuntimeVersion, installRuntime, runtimePaths } from "./service-runtime";
import type { ServiceController, ServiceDefinition } from "./cli/service";

test("both installers share an idempotent runtime, repairs preserve data, and uninstall removes only owned files", async () => {
  const root = mkdtempSync(join(tmpdir(), "localboard-service-"));
  try {
    const appRoot = join(root, "data");
    const source = join(root, "bundled");
    writeFileSync(source, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    const bundle = join(root, "LocalBoard.app");
    mkdirSync(bundle);
    const shim = join(root, "bin", "localboard");
    let definition: ServiceDefinition | undefined;
    let running = false;
    const controller: ServiceController = {
      status: () => ({ installed: !!definition, running }),
      install: (next, { start }) => { definition = next; running = start; },
      restart: () => { running = true; },
      uninstall: () => { definition = undefined; running = false; },
    };
    const common = { appRoot, source, version: "0.0.1", explicitHome: appRoot, controller };
    await installService({ ...common, installer: { kind: "app", path: bundle } });
    expect(currentRuntimeVersion(appRoot)).toBe("0.0.1");
    expect(definition?.executable).toBe(runtimePaths(appRoot).executable);
    const pointerTime = statSync(runtimePaths(appRoot).current).mtimeMs;
    await installService({ ...common, installer: { kind: "cli", path: shim } });
    expect(statSync(runtimePaths(appRoot).current).mtimeMs).toBe(pointerTime);
    expect(readFileSync(shim, "utf8")).toContain("runtime/current/localboard");
    await Promise.all([installRuntime({ ...common, version: "0.0.2" }), installRuntime({ ...common, version: "0.0.1" })]);
    expect(currentRuntimeVersion(appRoot)).toBe("0.0.2");
    expect(readlinkSync(runtimePaths(appRoot).current)).toBe("versions/0.0.2");
    expect(existsSync(join(runtimePaths(appRoot).versions, "0.0.1", "localboard"))).toBe(true);
    writeFileSync(join(appRoot, "user.db"), "fake user data");
    const removal = { appRoot, explicitHome: appRoot, cacheRoot: appRoot, preferences: [], controller };
    expect(await removeOrphanService(removal)).toBe(false);
    await uninstallService({ ...removal, deleteData: false });
    expect(existsSync(shim)).toBe(false);
    expect(existsSync(runtimePaths(appRoot).runtime)).toBe(false);
    expect(readFileSync(join(appRoot, "user.db"), "utf8")).toBe("fake user data");
    await installService({ ...common, installer: { kind: "app", path: bundle } });
    rmSync(bundle, { recursive: true });
    expect(await removeOrphanService(removal)).toBe(true);
    expect(existsSync(join(appRoot, "user.db"))).toBe(true);
    await uninstallService({ ...removal, deleteData: true });
    expect(existsSync(appRoot)).toBe(false);
    await uninstallService({ ...removal, cacheRoot: join(root, "missing-cache"), deleteData: true });
    expect(existsSync(appRoot)).toBe(false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
