import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultCacheRoot, defaultConfigRoot, loadCredentialsEnv, parseEnvText, resolveInstancePaths } from "./env";
import { DEFAULT_PORT, parseCliArgs } from "./index";

describe("CLI env & instance paths", () => {
  test("splits config (~/.config/localboard) and cache (~/.cache/localboard) with credentials.env", () => {
    const configRoot = defaultConfigRoot("/Users/alice", {});
    const cacheRoot = defaultCacheRoot("/Users/alice", {});
    expect(configRoot).toBe("/Users/alice/.config/localboard");
    expect(cacheRoot).toBe("/Users/alice/.cache/localboard");

    const paths = resolveInstancePaths({ configRoot, cacheRoot, env: {} });
    expect(paths.instance).toBe("default");
    expect(paths.instanceDir).toBe("/Users/alice/.config/localboard/instances/default");
    expect(paths.cacheDir).toBe("/Users/alice/.cache/localboard/instances/default");
    expect(paths.credentialsFile).toBe("/Users/alice/.config/localboard/instances/default/credentials.env");
    expect(paths.cacheFile).toBe("/Users/alice/.cache/localboard/instances/default/cache.db");
    expect(paths.tripsFile).toBe("/Users/alice/.cache/localboard/instances/default/trips.jsonl");
    expect(resolveInstancePaths({ instance: "work", env: { XDG_DATA_HOME: "/tmp/data" } }).userFile)
      .toBe("/tmp/data/localboard/instances/work/user.db");

    // Explicit --home keeps config and cache together in that folder.
    const explicit = resolveInstancePaths({ home: "/tmp/bj-test", env: {} });
    expect(explicit.instanceDir).toBe("/tmp/bj-test");
    expect(explicit.cacheDir).toBe("/tmp/bj-test");
    expect(explicit.cacheFile).toBe("/tmp/bj-test/cache.db");
    expect(explicit.userFile).toBe("/tmp/bj-test/user.db");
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

  test("loadCredentialsEnv prefers credentials.env, falls back to .env, and never overwrites shell env", () => {
    const dir = mkdtempSync(join(tmpdir(), "bj-cli-env-"));
    try {
      const resolveCredentials = () => resolveInstancePaths({ home: dir, env: {} }).credentialsFile;
      expect(resolveCredentials()).toBe(join(dir, "credentials.env"));
      expect(loadCredentialsEnv(dir, {})).toBeNull();

      writeFileSync(join(dir, ".env"), 'JIRA_EMAIL="legacy@team.com"\nJIRA_TOKEN="legacy-tok"\n');
      expect(resolveCredentials()).toBe(join(dir, ".env"));
      const env1: Record<string, string | undefined> = { JIRA_EMAIL: "shell@team.com" };
      expect(loadCredentialsEnv(dir, env1)).toBe(join(dir, ".env"));
      expect(env1.JIRA_EMAIL).toBe("shell@team.com");
      expect(env1.JIRA_TOKEN).toBe("legacy-tok");

      writeFileSync(join(dir, "credentials.env"), 'JIRA_EMAIL="new@team.com"\nJIRA_TOKEN="new-tok"\n');
      expect(resolveCredentials()).toBe(join(dir, "credentials.env"));
      const env2: Record<string, string | undefined> = {};
      expect(loadCredentialsEnv(dir, env2)).toBe(join(dir, "credentials.env"));
      expect(env2.JIRA_EMAIL).toBe("new@team.com");
      expect(env2.JIRA_TOKEN).toBe("new-tok");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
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

async function runCli(home: string, port: number, ...args: string[]) {
  const child = Bun.spawn([
    process.execPath, "--no-env-file", join(import.meta.dir, "index.ts"),
    "--home", home, "--port", String(port), ...args,
  ], { env: {}, stdout: "pipe", stderr: "pipe" });
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { exitCode, stdout, stderr };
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
