import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const homes: string[] = [];
const children: ReturnType<typeof Bun.spawn>[] = [];

/** The server runs in a child process: importing its client HTML must not leak into other test files. */
const HARNESS = `
import { startServer } from ${JSON.stringify(join(import.meta.dir, "start.ts"))};
const server = await startServer(JSON.parse(process.env.START_OPTIONS ?? "{}"));
console.log("PORT " + server.port);
await new Promise(() => {});
`;

function tempHome(): string {
  const home = mkdtempSync(join(tmpdir(), "bj-start-"));
  homes.push(home);
  return home;
}

function launch(home: string, options: { port?: number; fallback?: boolean }) {
  const env: Record<string, string | undefined> = {
    ...process.env,
    LOCALBOARD_HOME: home,
    HOME: home,
    NODE_ENV: "production",
    START_OPTIONS: JSON.stringify(options),
  };
  delete env.PORT;
  const child = Bun.spawn([process.execPath, "--no-env-file", "-e", HARNESS], {
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  children.push(child);
  return child;
}

async function startedPort(child: ReturnType<typeof Bun.spawn>): Promise<number> {
  const reader = (child.stdout as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  let output = "";
  const announce = (async () => {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return undefined;
      output += decoder.decode(value, { stream: true });
      const match = output.match(/PORT (\d+)/);
      if (match) return Number(match[1]);
    }
  })();
  const exited = child.exited.then(async () => ({ error: await new Response(child.stderr as ReadableStream<Uint8Array>).text() }));
  try {
    const result = await Promise.race([announce, exited]);
    if (typeof result !== "number") {
      throw new Error(`Server exited before listening: ${result?.error ?? "no output"}`);
    }
    return result;
  } finally {
    reader.releaseLock();
  }
}

async function stop(child: ReturnType<typeof Bun.spawn>) {
  if (child.exitCode === null && child.signalCode === null) child.kill();
  await child.exited;
}

afterEach(async () => {
  for (const child of children.splice(0)) await stop(child);
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

/** Holds a high 3810-381x port and proves the next one is free, so the fallback test never touches 4747. */
async function busyPort(): Promise<{ port: number; stop: () => Promise<void> }> {
  for (let port = 3810; port <= 3817; port++) {
    let blocker: ReturnType<typeof Bun.serve>;
    try {
      blocker = Bun.serve({ hostname: "127.0.0.1", port, fetch: () => new Response("busy") });
    } catch {
      continue;
    }
    try {
      const probe = Bun.serve({ hostname: "127.0.0.1", port: port + 1, fetch: () => new Response("free") });
      await probe.stop(true);
      return { port, stop: () => blocker.stop(true) };
    } catch {
      await blocker.stop(true);
    }
  }
  throw new Error("No free consecutive ports in 3810-3818 for the fallback test.");
}

async function freePort(): Promise<number> {
  for (let port = 3810; port <= 3819; port++) {
    try {
      const probe = Bun.serve({ hostname: "127.0.0.1", port, fetch: () => new Response("free") });
      await probe.stop(true);
      return port;
    } catch {}
  }
  throw new Error("No free port in 3810-3819 for the redirect test.");
}

describe("server port selection", () => {
  test("moves to the next port when the preferred one is taken, then reuses the saved winner", async () => {
    const home = tempHome();
    const busy = await busyPort();
    try {
      const firstChild = launch(home, { port: busy.port, fallback: true });
      expect(await startedPort(firstChild)).toBe(busy.port + 1);
      const saved: { port?: number } = await Bun.file(join(home, "settings.json")).json();
      expect(saved.port).toBe(busy.port + 1);
      await stop(firstChild);

      const secondChild = launch(home, {});
      expect(await startedPort(secondChild)).toBe(busy.port + 1);
    } finally {
      await busy.stop();
    }
  }, 30_000);
});

describe("canonical origin", () => {
  test("redirects localhost to 127.0.0.1 with a 308, keeping path and query", async () => {
    const home = tempHome();
    const port = await freePort();
    const child = launch(home, { port, fallback: false });
    const listening = await startedPort(child);
    expect(listening).toBe(port);

    const redirected = await fetch(`http://localhost:${port}/api/profiles?x=1`, {
      redirect: "manual",
    });
    expect(redirected.status).toBe(308);
    expect(redirected.headers.get("location")).toBe(`http://127.0.0.1:${port}/api/profiles?x=1`);

    // `localhost` prefers ::1, so the app page redirects through the IPv6 loopback listener too.
    const page = await fetch(`http://localhost:${port}/board/1/all?x=1`, { redirect: "manual" });
    expect(page.status).toBe(308);
    expect(page.headers.get("location")).toBe(`http://127.0.0.1:${port}/board/1/all?x=1`);

    const direct = await fetch(`http://127.0.0.1:${port}/api/profiles`);
    expect(direct.status).toBe(200);
    expect((await direct.json()) as { profiles: unknown[] }).toHaveProperty("profiles");
  }, 30_000);
});
