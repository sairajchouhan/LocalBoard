import { describe, expect, test } from "bun:test";
import { TOKEN_PAGE } from "./jira-problem";
import { createSetupRoutes, type SetupRoutesDeps } from "./setup-routes";

function localRequest(path: string, init: RequestInit = {}) {
  return new Request(`http://127.0.0.1:3002${path}`, {
    headers: { host: "127.0.0.1:3002", origin: "http://127.0.0.1:3002", ...(init.headers as Record<string, string>) },
    ...init,
  });
}

function makeDeps(overrides: Partial<SetupRoutesDeps<string>> = {}): SetupRoutesDeps<string> {
  return {
    index: "index.html",
    defaults: () => ({ site: "", email: "", hasToken: false, boards: [], writes: true }),
    envToken: () => undefined,
    currentSettings: () => ({}),
    connect: async ({ site, email }) => ({
      site,
      user: { id: "u-1", name: email },
      boards: [{ id: 7, name: "Eng" }],
      partial: false,
    }),
    searchBoards: async () => ({ boards: [{ id: 7, name: "Eng" }], partial: false }),
    verifyBoards: async ({ boards }) => boards.map(Number),
    saveSetup: async () => {},
    reloadRuntime: async () => {},
    log: () => {},
    ...overrides,
  };
}

describe("createSetupRoutes", () => {
  test("every /api/* setup route enforces local-only access", async () => {
    const routes = createSetupRoutes(makeDeps());
    const crossOrigin = (path: string, method = "GET") =>
      new Request(`http://127.0.0.1:3002${path}`, {
        method,
        headers: { host: "127.0.0.1:3002", origin: "https://evil.example" },
      });

    expect((await routes["/api/client"](crossOrigin("/api/client"))).status).toBe(403);
    expect((await routes["/api/setup/status"](crossOrigin("/api/setup/status"))).status).toBe(403);
    expect((await routes["/api/setup/connect"].POST(crossOrigin("/api/setup/connect", "POST"))).status).toBe(403);
    expect((await routes["/api/setup/boards"].POST(crossOrigin("/api/setup/boards", "POST"))).status).toBe(403);
    expect((await routes["/api/setup/complete"].POST(crossOrigin("/api/setup/complete", "POST"))).status).toBe(403);
    expect((await routes["/api/setup/import"].POST(crossOrigin("/api/setup/import", "POST"))).status).toBe(403);
  });

  test("an import verifies against the site, never returns the token, and reports a denied read by profile only", async () => {
    let result: "imported" | "denied" | "missing" = "imported";
    const verifiedSites: string[] = [];
    let reloads = 0;
    let configured = false;
    const routes = createSetupRoutes(
      makeDeps({
        profileId: "personal",
        currentSettings: () => ({ site: "https://team.atlassian.net", boards: [7] }),
        configured: () => configured,
        reloadRuntime: async () => {
          reloads++;
        },
        importLegacy: async (_source, verify) => {
          if (result !== "imported") return { status: result };
          const credentials = { email: "kc@team.example", token: "kc-secret" };
          const verified = await verify(credentials);
          verifiedSites.push(verified.site);
          configured = true;
          return { status: "imported", credentials, verified };
        },
      }),
    );
    const post = (body: unknown) => routes["/api/setup/import"].POST(
      localRequest("/api/setup/import", { method: "POST", body: JSON.stringify(body) }),
    );

    expect((await post({ source: "elsewhere" })).status).toBe(400);
    const launched = await post({ source: "keychain" });
    expect(launched.status).toBe(200);
    const text = await launched.text();
    expect(JSON.parse(text)).toEqual({ ok: true, launched: true });
    expect(text).not.toContain("kc-secret");
    expect(verifiedSites).toEqual(["https://team.atlassian.net"]);
    expect(reloads).toBe(1);

    result = "denied";
    const denied = await post({ source: "keychain" });
    expect(denied.status).toBe(422);
    expect(await denied.json()).toEqual({
      error: 'LocalBoard was not allowed to read the Keychain for profile "personal". Paste an API token instead.',
    });
    result = "missing";
    expect((await (await post({ source: "file" })).json()).error).toContain('No saved LocalBoard credential for profile "personal" in credentials.env');
  });

  test("an import without saved boards continues to space selection without the token", async () => {
    const routes = createSetupRoutes(
      makeDeps({
        configured: () => false,
        importLegacy: async (_source, verify) => {
          const credentials = { email: "kc@team.example", token: "kc-secret" };
          return { status: "imported", credentials, verified: await verify(credentials) };
        },
      }),
    );
    const response = await routes["/api/setup/import"].POST(
      localRequest("/api/setup/import", { method: "POST", body: JSON.stringify({ source: "keychain", site: "team.atlassian.net" }) }),
    );
    const text = await response.text();
    expect(text).not.toContain("kc-secret");
    expect(JSON.parse(text)).toMatchObject({ ok: true, launched: false, email: "kc@team.example", site: "https://team.atlassian.net", boards: [{ id: 7 }] });
  });

  test("serves setup status and falls back to env token for connect and board search", async () => {
    const seenTokens: string[] = [];
    const routes = createSetupRoutes(
      makeDeps({
        defaults: () => ({ site: "https://team.atlassian.net", email: "alex@team.com", hasToken: true, boards: [7], writes: false }),
        envToken: () => "  env-secret  ",
        connect: async (input) => {
          seenTokens.push(input.token);
          return { site: input.site, user: { id: "u-1", name: "Alex" }, boards: [], partial: false };
        },
        searchBoards: async (input) => {
          seenTokens.push(input.token);
          return { boards: [{ id: 9, name: input.name }], partial: false };
        },
      }),
    );

    const status = await routes["/api/setup/status"](localRequest("/api/setup/status"));
    expect(status.status).toBe(200);
    expect(await status.json()).toEqual({
      needsSetup: true,
      site: "https://team.atlassian.net",
      email: "alex@team.com",
      hasToken: true,
      boards: [7],
      writes: false,
      tokenPage: TOKEN_PAGE,
    });

    const connect = await routes["/api/setup/connect"].POST(
      localRequest("/api/setup/connect", {
        method: "POST",
        body: JSON.stringify({ site: "team.atlassian.net", email: "alex@team.com", token: "   " }),
      }),
    );
    expect(connect.status).toBe(200);

    const search = await routes["/api/setup/boards"].POST(
      localRequest("/api/setup/boards", {
        method: "POST",
        body: JSON.stringify({ site: "team.atlassian.net", email: "alex@team.com", name: "Platform" }),
      }),
    );
    expect(search.status).toBe(200);
    expect(await search.json()).toEqual({ boards: [{ id: 9, name: "Platform" }], partial: false });
    expect(seenTokens).toEqual(["env-secret", "env-secret"]);
  });

  test("completes setup in order, enforces the 409 lock, and releases the lock on reload failure", async () => {
    const steps: string[] = [];
    const gate = Promise.withResolvers<void>();
    let failReload = true;
    const routes = createSetupRoutes(
      makeDeps({
        envToken: () => "env-tok",
        currentSettings: () => ({ port: 3002 }),
        verifyBoards: async ({ boards }) => {
          steps.push("verify");
          expect(boards).toEqual([7, "https://team.atlassian.net/jira/software/projects/ENG/boards/9"]);
          await gate.promise;
          return [7, 9];
        },
        saveSetup: async (credentials, settings) => {
          steps.push("save");
          expect(credentials).toEqual({ email: "alex@team.com", token: "env-tok" });
          expect(settings).toEqual({
            port: 3002,
            site: "https://team.atlassian.net",
            boards: [7, 9],
            writes: true,
          });
        },
        reloadRuntime: async () => {
          steps.push("reload");
          if (failReload) {
            failReload = false;
            throw new Error("Reload failed");
          }
        },
      }),
    );

    const req = () =>
      localRequest("/api/setup/complete", {
        method: "POST",
        body: JSON.stringify({
          site: "team.atlassian.net",
          email: "  alex@team.com  ",
          boards: [7, "https://team.atlassian.net/jira/software/projects/ENG/boards/9", { bad: true }],
        }),
      });

    const first = routes["/api/setup/complete"].POST(req());
    const concurrent = await routes["/api/setup/complete"].POST(req());
    expect(concurrent.status).toBe(409);
    expect(await concurrent.json()).toEqual({ error: "Setup is already finishing." });

    gate.resolve();
    const failed = await first;
    expect(failed.status).toBe(422);
    expect(await failed.json()).toEqual({ error: "Reload failed" });
    expect(steps).toEqual(["verify", "save", "reload"]);

    // Lock released in finally: retrying now succeeds and hot-reloads into the runtime.
    steps.length = 0;
    const ok = await routes["/api/setup/complete"].POST(req());
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({
      ok: true,
      site: "https://team.atlassian.net",
      boards: [7, 9],
      writes: true,
    });
    expect(steps).toEqual(["verify", "save", "reload"]);
  });
});
