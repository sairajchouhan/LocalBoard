// Adapted from pingdotgg/t3code@2306a1f2 apps/desktop/src/backend/DesktopBackendManager.ts
import { spawn } from "node:child_process";
import { isAbsolute } from "node:path";
import { Duplex } from "node:stream";
import { appRootIdentity } from "@localboard/contracts/app-root";
import {
  DESKTOP_BOOTSTRAP_FD,
  parseDesktopBootstrapReply,
  readDesktopMessage,
  type DesktopBootstrap,
} from "@localboard/contracts/desktop-bootstrap";
import { parseServerReadiness, READINESS_PATH, type ServerReadiness } from "@localboard/contracts/readiness";

export type DesktopBackend = {
  readiness: ServerReadiness;
  /** Whether this app started the listener (an owned sidecar) or attached to one the CLI already runs. */
  owned: boolean;
  /** Settles when an owned sidecar exits, for whatever reason; never settles for an attached listener. */
  exited: Promise<void>;
  close(): Promise<void>;
};

export async function startBackend(options: {
  executable: string;
  args: string[];
  bootstrap: DesktopBootstrap;
  appRoot: string;
  version: string;
  signal: AbortSignal;
}): Promise<DesktopBackend> {
  const { executable, args, bootstrap, appRoot, version, signal } = options;
  signal.throwIfAborted();
  if (!isAbsolute(executable)) throw new Error("The LocalBoard server executable must have an absolute path.");

  const child = spawn(executable, [...args, "--bootstrap-fd", String(DESKTOP_BOOTSTRAP_FD)], {
    stdio: ["ignore", "inherit", "inherit", "pipe"],
  });
  const exited = new Promise<void>((resolve) => child.once("close", () => resolve()));
  const pipe = child.stdio[DESKTOP_BOOTSTRAP_FD];
  let closing: Promise<void> | undefined;
  const close = () => closing ??= (async () => {
    pipe?.destroy();
    if (child.pid && child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), 5_000).unref();
    try {
      await exited;
    } finally {
      clearTimeout(timer);
    }
  })();

  try {
    if (!(pipe instanceof Duplex)) {
      child.on("error", () => {});
      throw new Error("Could not open the LocalBoard desktop startup pipe.");
    }
    const failed = new AbortController();
    child.on("error", (error) => failed.abort(error));
    pipe.on("error", (error) => failed.abort(error));
    const startupSignal = AbortSignal.any([signal, failed.signal, AbortSignal.timeout(30_000)]);
    const response = readDesktopMessage(pipe, startupSignal);
    pipe.write(JSON.stringify(bootstrap) + "\n");
    const reply = parseDesktopBootstrapReply(await response);
    if (reply.kind === "legacy") {
      throw new Error("An older LocalBoard server is running for this app home. Open it in your browser or stop it and relaunch.");
    }

    const expected = reply.readiness;
    // An independent server (`localboard`) on another version is left alone; after an app update it needs its own.
    if (reply.kind === "attached" && expected.appRootId === appRootIdentity(appRoot) && expected.version !== version) {
      throw new Error(
        `LocalBoard ${expected.version} is already running for this app home` +
        `${expected.owner.kind === "cli" ? " (started with the localboard command)" : ""}, and this app is ${version}. ` +
        "Run `localboard update` and restart that server, or stop it, then open LocalBoard again.",
      );
    }
    if (expected.appRootId !== appRootIdentity(appRoot) || expected.version !== version ||
      (reply.kind === "owned" && (expected.owner.pid !== child.pid || expected.owner.kind !== "desktop"))) {
      throw new Error("The running LocalBoard server is incompatible with this desktop app.");
    }
    const probe = await fetch(expected.url + READINESS_PATH, {
      redirect: "error",
      signal: AbortSignal.any([startupSignal, AbortSignal.timeout(3_000)]),
    });
    const ready = probe.ok ? parseServerReadiness(await probe.json()) : undefined;
    if (!ready || ready.url !== expected.url || ready.appRootId !== expected.appRootId ||
      ready.version !== expected.version || ready.owner.id !== expected.owner.id ||
      ready.owner.pid !== expected.owner.pid || ready.owner.kind !== expected.owner.kind) {
      throw new Error("The LocalBoard server did not confirm desktop startup.");
    }

    if (reply.kind === "attached") {
      await close();
      return { readiness: ready, owned: false, exited: new Promise<void>(() => {}), close: async () => {} };
    }
    return { readiness: ready, owned: true, exited, close };
  } catch (error) {
    await close();
    throw error;
  }
}
