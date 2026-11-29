import { expect, test } from "bun:test";
import { runSetup, SetupError, type SetupIO } from "./setup-flow";

const site = "https://fixture.atlassian.net";
const account = { JIRA_URL: site, JIRA_EMAIL: "tester@example.test", JIRA_TOKEN: "synthetic-token" };
function checkOnly(fetch: SetupIO["fetch"], log: SetupIO["log"] = () => {}): SetupIO {
  const unavailable = async () => {
    throw new Error("Check mode must not prompt or save");
  };
  return { fetch, log, ask: unavailable, secret: unavailable, save: unavailable };
}

test("terminal setup check verifies the account, board and permissions with authenticated reads", async () => {
  const paths: string[] = [];
  const messages: string[] = [];
  await runSetup(true, account, { boards: [7] }, checkOnly(async (url, init) => {
    const { origin, pathname, searchParams } = new URL(url);
    expect(origin).toBe(site);
    expect(init.method).toBeUndefined();
    expect(new Headers(init.headers).get("Authorization")).toBe(
      `Basic ${btoa(`${account.JIRA_EMAIL}:${account.JIRA_TOKEN}`)}`,
    );
    expect(init.signal?.aborted).toBe(false);
    paths.push(pathname);
    if (pathname === "/rest/api/3/myself")
      return Response.json({ accountId: "fixture-account", displayName: "Test User" });
    if (pathname === "/rest/agile/1.0/board/7")
      return Response.json({ name: "Test board", location: { projectKey: "TEST" } });
    if (pathname === "/rest/api/3/mypermissions") {
      expect(searchParams.get("projectKey")).toBe("TEST");
      return Response.json({ permissions: { EDIT_ISSUES: { havePermission: false } } });
    }
    return Response.json({});
  }, (message) => messages.push(message)));

  expect(paths).toEqual([
    "/rest/api/3/myself",
    "/rest/agile/1.0/board/7",
    "/rest/agile/1.0/board/7/configuration",
    "/rest/api/3/mypermissions",
  ]);
  expect(messages).toContain("Verified board 7: Test board (TEST).");
  expect(messages.join("\n")).toContain("Your account can't edit issues in TEST.");
  expect(messages).toContain("Setup is valid: Jira accepts your token and you can read every board.");
});

test("terminal setup check diagnoses a refused token using an unauthenticated site read", async () => {
  const requests: { path: string; auth: string | null }[] = [];
  const check = runSetup(true, account, { boards: [7] }, checkOnly(async (url, init) => {
    const path = new URL(url).pathname;
    requests.push({ path, auth: new Headers(init.headers).get("Authorization") });
    return path === "/rest/api/3/serverInfo"
      ? Response.json({ baseUrl: site })
      : new Response("Unauthorized", { status: 401 });
  }));
  await expect(check).rejects.toBeInstanceOf(SetupError);
  await expect(check).rejects.toThrow("is a Jira site, but it rejected your email and API token (401)");
  expect(requests).toEqual([
    { path: "/rest/api/3/myself", auth: expect.stringMatching(/^Basic /) },
    { path: "/rest/api/3/serverInfo", auth: null },
  ]);
});

test("terminal setup check reports a timeout with the setup error type", async () => {
  const check = runSetup(true, account, { boards: [7] }, checkOnly(async () => {
    throw new DOMException("Synthetic timeout", "TimeoutError");
  }));
  await expect(check).rejects.toBeInstanceOf(SetupError);
  await expect(check).rejects.toThrow("fixture.atlassian.net didn't answer in time");
});

test("interactive terminal setup reads all board pages past the browser pagination cap", async () => {
  const boardPages: string[] = [];
  const messages: string[] = [];
  const answers = [site, account.JIRA_EMAIL, "301", "no"];
  let saved: { boards?: number[] } | undefined;

  await runSetup(false, {}, {}, {
    fetch: async (url) => {
      const { pathname, searchParams } = new URL(url);
      if (pathname === "/rest/api/3/myself")
        return Response.json({ accountId: "fixture-account", displayName: "Test User" });
      if (pathname === "/rest/agile/1.0/board") {
        boardPages.push(`${pathname}?${searchParams.toString()}`);
        const startAt = Number(searchParams.get("startAt"));
        if (startAt < 300) {
          return Response.json({
            isLast: false,
            values: Array.from({ length: 50 }, (_, i) => ({
              id: startAt + i + 1,
              name: `Board ${startAt + i + 1}`,
              type: "kanban",
            })),
          });
        }
        return Response.json({ isLast: true, values: [{ id: 301, name: "Final Board", type: "kanban" }] });
      }
      if (pathname === "/rest/agile/1.0/board/301")
        return Response.json({ name: "Final Board", location: { projectKey: "FIN" } });
      if (pathname === "/rest/api/3/mypermissions") return Response.json({ permissions: {} });
      return Response.json({});
    },
    ask: async () => answers.shift() ?? "",
    secret: async () => account.JIRA_TOKEN,
    log: (line) => messages.push(line),
    save: async (_credentials, local) => {
      saved = local;
    },
  });

  expect(boardPages).toHaveLength(7);
  expect(messages.join("\n")).toContain("Your account can see 301 boards.");
  expect(saved?.boards).toEqual([301]);
});
