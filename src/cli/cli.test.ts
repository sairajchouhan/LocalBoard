import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultAppRoot, defaultCacheRoot, parseEnvText, resolveInstancePaths } from "./env";
import { listenerPort, parseCliArgs, serverIdentity } from "./index";
import { DEFAULT_PORT } from "@/server/config";

describe("CLI env & instance paths", () => {
  test("uses one app root for durable data and a sibling cache root", () => {
    expect(defaultAppRoot("/Users/alice", {}, "darwin")).toBe(
      "/Users/alice/Library/Application Support/Localboard",
    );
    expect(defaultCacheRoot("/Users/alice", {}, "darwin")).toBe("/Users/alice/Library/Caches/Localboard");
    expect(defaultAppRoot("/home/alice", {}, "linux")).toBe("/home/alice/.local/share/localboard");
    expect(defaultCacheRoot("/home/alice", {}, "linux")).toBe("/home/alice/.cache/localboard");
    expect(defaultAppRoot("/home/alice", { XDG_DATA_HOME: "/tmp/data" }, "linux")).toBe(
      "/tmp/data/localboard",
    );
    expect(defaultCacheRoot("/home/alice", { XDG_CACHE_HOME: "/tmp/cache" }, "linux")).toBe(
      "/tmp/cache/localboard",
    );

    const paths = resolveInstancePaths({ homeDir: "/Users/alice", env: {}, platform: "darwin" });
    expect(paths.instance).toBe("default");
    expect(paths.appRoot).toBe("/Users/alice/Library/Application Support/Localboard");
    expect(paths.cacheRoot).toBe("/Users/alice/Library/Caches/Localboard");
    expect(paths.instanceDir).toBe("/Users/alice/Library/Application Support/Localboard");
    expect(paths.cacheDir).toBe("/Users/alice/Library/Caches/Localboard");
    expect(paths.cacheFile).toBe("/Users/alice/Library/Caches/Localboard/cache.db");
    expect(paths.tripsFile).toBe("/Users/alice/Library/Caches/Localboard/trips.jsonl");
    expect(paths.userFile).toBe("/Users/alice/Library/Application Support/Localboard/user.db");

    const work = resolveInstancePaths({ instance: "work", homeDir: "/Users/alice", env: {}, platform: "darwin" });
    expect(work.instanceDir).toBe("/Users/alice/Library/Application Support/Localboard/profiles/work");
    expect(work.cacheDir).toBe("/Users/alice/Library/Caches/Localboard/profiles/work");
    expect(work.userFile).toBe("/Users/alice/Library/Application Support/Localboard/profiles/work/user.db");

    // LOCALBOARD_HOME (or an explicit home) keeps durable data and cache together in that folder.
    const explicit = resolveInstancePaths({ home: "/tmp/bj-test", env: { LOCALBOARD_HOME: "/tmp/other" } });
    expect(explicit.appRoot).toBe("/tmp/bj-test");
    expect(explicit.instanceDir).toBe("/tmp/bj-test");
    expect(explicit.cacheDir).toBe("/tmp/bj-test");
    expect(explicit.cacheFile).toBe("/tmp/bj-test/cache.db");
    expect(explicit.userFile).toBe("/tmp/bj-test/user.db");

    const envHome = resolveInstancePaths({ env: { LOCALBOARD_HOME: "/tmp/bj-env" } });
    expect(envHome.appRoot).toBe("/tmp/bj-env");
    expect(envHome.instanceDir).toBe("/tmp/bj-env");
  });

  test("parseEnvText handles quotes, export prefixes, and comments", () => {
    const parsed = parseEnvText(`
      # comment
      JIRA_EMAIL="alex@team.com"
      export JIRA_TOKEN='secret-tok'
      PLAIN=hello # inline comment
    `);
    expect(parsed).toEqual({
      JIRA_EMAIL: "alex@team.com",
      JIRA_TOKEN: "secret-tok",
      PLAIN: "hello",
    });
  });
});

describe("CLI argument parsing", () => {
  test("uses collision-free default port 4747 and parses flags and subcommands", () => {
    expect(DEFAULT_PORT).toBe(4747);
    expect(parseCliArgs([])).toMatchObject({ command: "start", instance: "default", noOpen: false });
    expect(parseCliArgs(["start", "--instance", "work", "--port", "3010", "--no-open"])).toMatchObject({
      command: "start",
      instance: "work",
      port: 3010,
      noOpen: true,
    });
    expect(parseCliArgs(["start", "--desktop"])).toMatchObject({
      command: "start",
      instance: "default",
      noOpen: true,
      desktop: true,
    });
    expect(parseCliArgs(["status"])).toMatchObject({ command: "status" });
    expect(parseCliArgs(["open"])).toMatchObject({ command: "open" });
    expect(parseCliArgs(["--port=1"]).port).toBe(1);
    expect(parseCliArgs(["-p", "65535"]).port).toBe(65535);
    expect(() => parseCliArgs(["--port", "99999"])).toThrow(/between 1 and 65535/);
    expect(() => parseCliArgs(["--port=4.5"])).toThrow(/between 1 and 65535/);
    expect(() => parseCliArgs(["-p"])).toThrow(/between 1 and 65535/);
    expect(() => parseCliArgs(["bogus"])).toThrow(/Unknown command/);
  });
});

async function runCliArgs(home: string, ...args: string[]) {
  const child = Bun.spawn([
    process.execPath, "--no-env-file", join(import.meta.dir, "index.ts"),
    "--home", home, ...args,
  ], { env: {}, stdout: "pipe", stderr: "pipe" });
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { exitCode, stdout, stderr };
}

async function runCli(home: string, port: number, ...args: string[]) {
  return runCliArgs(home, "--port", String(port), ...args);
}

/** Records a listener in the app root's listener.sqlite, as a running CLI would. */
function recordListener(home: string, port: number) {
  const db = new Database(join(home, "listener.sqlite"));
  try {
    db.exec(
      "CREATE TABLE IF NOT EXISTS listener (port INTEGER NOT NULL, pid INTEGER NOT NULL, server_id TEXT NOT NULL, started_at INTEGER NOT NULL)",
    );
    db.exec("DELETE FROM listener");
    db.query("INSERT INTO listener (port, pid, server_id, started_at) VALUES (?, ?, ?, ?)").run(
      port,
      process.pid,
      serverIdentity(home),
      Date.now(),
    );
  } finally {
    db.close();
  }
}

describe("CLI listener discovery", () => {
  test("uses the app home's listener and selects an existing profile for Desktop and status", async () => {
    const home = mkdtempSync(join(tmpdir(), "bj-cli-discovery-"));
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      routes: {
        "/api/profiles": () => Response.json({
          serverId: String(Bun.hash(home)),
          profiles: [{ id: "default", label: "Default" }, { id: "personal", label: "Personal" }],
        }),
        "/api/p/personal/client": () => Response.json({ needsSetup: true }),
      },
      fetch: () => new Response(null, { status: 404 }),
    });
    try {
      const port = Number(server.url.port);
      const desktop = await runCli(home, port, "start", "--desktop", "--instance", "personal");
      expect(desktop.exitCode).toBe(0);
      expect(desktop.stdout).toContain(`LOCALBOARD_READY ${server.url.origin}/p/personal`);

      const status = await runCli(home, port, "status", "--instance", "personal");
      expect(status.exitCode).toBe(0);
      expect(status.stdout).toContain(`waiting for browser setup at ${server.url.origin}/p/personal`);

      const missing = await runCli(home, port, "start", "--desktop", "--instance", "missing");
      expect(missing.exitCode).toBe(1);
      expect(missing.stderr).toContain('Profile "missing" does not exist. Available profiles: default, personal.');
      expect(missing.stdout).not.toContain("LOCALBOARD_READY");
    } finally {
      await server.stop(true);
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("rejects foreign 503 responses and a Localboard listener for another home", async () => {
    const home = mkdtempSync(join(tmpdir(), "bj-cli-foreign-"));
    let unavailable = true;
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => unavailable
        ? Response.json({ error: "temporarily unavailable" }, { status: 503 })
        : Response.json({ serverId: "another-home", profiles: [{ id: "default", label: "Default" }] }),
    });
    try {
      const port = Number(server.url.port);
      const desktop = await runCli(home, port, "start", "--desktop");
      expect(desktop.exitCode).toBe(1);
      expect(desktop.stderr).toContain("already in use by another process");
      expect(desktop.stdout).not.toContain("LOCALBOARD_READY");

      unavailable = false;
      const open = await runCli(home, port, "open");
      expect(open.exitCode).toBe(1);
      expect(open.stderr).toContain("already in use by another process");
    } finally {
      await server.stop(true);
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("CLI listener table", () => {
  test("reads a real listener table and treats an old user_version database as empty", () => {
    const home = mkdtempSync(join(tmpdir(), "bj-cli-listener-"));
    const db = new Database(join(home, "listener.sqlite"));
    try {
      db.exec("PRAGMA user_version = 4748");
      expect(listenerPort(db)).toBeUndefined();

      db.exec(
        "CREATE TABLE listener (port INTEGER NOT NULL, pid INTEGER NOT NULL, server_id TEXT NOT NULL, started_at INTEGER NOT NULL)",
      );
      db.query("INSERT INTO listener (port, pid, server_id, started_at) VALUES (?, ?, ?, ?)").run(
        4753,
        process.pid,
        serverIdentity(home),
        Date.now(),
      );
      expect(listenerPort(db)).toBe(4753);
    } finally {
      db.close();
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("attaches to the listener recorded in the table when no port is given", async () => {
    const home = mkdtempSync(join(tmpdir(), "bj-cli-attach-"));
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      routes: {
        "/api/profiles": () => Response.json({
          serverId: serverIdentity(home),
          profiles: [{ id: "default", label: "Default" }, { id: "personal", label: "Personal" }],
        }),
        "/api/p/personal/client": () => Response.json({ needsSetup: true }),
      },
      fetch: () => new Response(null, { status: 404 }),
    });
    try {
      recordListener(home, Number(server.url.port));

      const desktop = await runCliArgs(home, "start", "--desktop", "--instance", "personal");
      expect(desktop.exitCode).toBe(0);
      expect(desktop.stdout).toContain(`LOCALBOARD_READY ${server.url.origin}/p/personal`);

      const status = await runCliArgs(home, "status", "--instance", "personal");
      expect(status.exitCode).toBe(0);
      expect(status.stdout).toContain(`URL:         ${server.url.origin}/p/personal`);
      expect(status.stdout).toContain(`waiting for browser setup at ${server.url.origin}/p/personal`);
    } finally {
      await server.stop(true);
      rmSync(home, { recursive: true, force: true });
    }
  });
});
