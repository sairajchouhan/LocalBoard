import { expect, spyOn, test } from "bun:test";
import { Database } from "bun:sqlite";
import { issueStore } from "./issue-store";
import { createPropertyCache } from "./property-cache";
import { propertyFeed } from "./property-feed";

test("enrichment runs once and watcher and link refreshes preserve the cached revision", async () => {
  using db = new Database(":memory:");
  const issues = issueStore(db);
  const key = "TEST-1", updated = new Date().toISOString();
  const issue = { key, summary: "Test issue", status: "todo", assignee: null, labels: [], comments: 0, updated, resolved: null };
  const full = { id: "100", fields: { created: updated, watches: { watchCount: 0 } } };
  issues.put({ key, slim: issue, full });

  const history = Promise.withResolvers<Response>();
  const paths: string[] = [];
  const cache = createPropertyCache({
    db,
    boards: () => [],
    maxAgeMs: 6 * 3600_000,
    jira: async (path) => {
      paths.push(path);
      if (path.endsWith("/changelog/bulkfetch")) return (await history.promise).json();
      if (path.endsWith("/remotelink")) return Response.json([{ object: { url: "https://example.com/one" } }]).json();
      throw new Error(`Unexpected read: ${path}`);
    },
  });

  const running = cache.enrich();
  expect(cache.pending).toBe(1);
  await cache.enrich();
  expect(paths).toEqual(["/rest/api/3/changelog/bulkfetch"]);
  history.resolve(Response.json({ issueChangeLogs: [] }));
  await running;
  expect(cache.pending).toBe(0);
  expect(paths).toEqual(["/rest/api/3/changelog/bulkfetch", "/rest/api/3/issue/TEST-1/remotelink"]);

  const { poll } = propertyFeed({ store: issues, read: (run) => db.transaction(run)(), boards: () => [1],
    pending: () => cache.pending, sync: () => ({ errors: [], syncing: [] }) });
  const first = poll();
  expect(first).toMatchObject({ entries: {
    [key]: { links: ["https://example.com/one"], watchers: [], watchersComplete: true },
  } });
  const remote = { remoteLinks: ["https://example.com/two"], linkTitles: { "https://example.com/two": "Second link" } };
  expect(cache.storeRemoteLinks(key, remote)).toBe(true);
  expect(cache.storeRemoteLinks(key, remote)).toBe(false);
  const second = poll(first.revision);
  expect(second).toMatchObject({ kind: "delta", entries: { [key]: { links: remote.remoteLinks } } });
  cache.storeWatchers(key, { watchers: [], watchersComplete: true });
  expect(poll(second.revision).kind).toBe("unchanged");

  issues.put({ key, slim: { ...issue, updated: "9999-01-01" }, full });
  cache.storeWatchers(key, { watchers: [{ id: "one", name: "Watcher" }], watchersComplete: true });
  expect(issues.propertyRows([1])[0]?.source_updated).toBe(updated);
  expect(poll(second.revision)).toMatchObject({ entries: { [key]: { links: [] } }, progress: { pending: 1, completed: 0 } });
});

test("idle enrichment scans wait thirty seconds unless issues or remote links change", async () => {
  using db = new Database(":memory:");
  issueStore(db);
  using clock = spyOn(Date, "now");
  const now = Date.now();
  clock.mockReturnValue(now);
  const cache = createPropertyCache({
    db, boards: () => [], maxAgeMs: 6 * 3600_000,
    jira: async () => { throw new Error("No issues are due"); },
  });
  db.run("INSERT INTO issue_properties VALUES ('TEST-1', '', 1, '{}')");
  using query = spyOn(db, "query");
  const scans = () => query.mock.calls.filter(([sql]) => sql.includes("FROM issue_properties p JOIN issues")).length;

  await cache.enrich();
  clock.mockReturnValue(now + 5_000);
  await cache.enrich();
  expect(scans()).toBe(1);
  clock.mockReturnValue(now + 30_000);
  await cache.enrich();
  expect(scans()).toBe(2);

  cache.issueChanged();
  await cache.enrich();
  expect(scans()).toBe(3);
  const links = { remoteLinks: ["https://example.com/one"], linkTitles: { "https://example.com/one": "One" } };
  expect(cache.storeRemoteLinks("TEST-1", links)).toBe(true);
  await cache.enrich();
  expect(scans()).toBe(4);
  expect(cache.storeRemoteLinks("TEST-1", links)).toBe(false);
  await cache.enrich();
  expect(scans()).toBe(4);
});

test("a recently updated issue's recheck reads its web links alone, further apart as the update ages", async () => {
  using db = new Database(":memory:");
  const issues = issueStore(db);
  using clock = spyOn(Date, "now");
  const start = Date.parse("2026-12-04T10:00:00.000Z");
  clock.mockReturnValue(start);
  const key = "TEST-1", updated = new Date(start).toISOString();
  const issue = { key, summary: "Test issue", status: "todo", assignee: null, labels: [], comments: 0, updated, resolved: null };
  issues.put({ key, slim: issue, full: { id: "100", fields: { created: updated, watches: { watchCount: 2 } } } });
  const paths: string[] = [];
  let links = ["https://example.com/one"];
  const cache = createPropertyCache({
    db, boards: () => [], maxAgeMs: 6 * 3600_000,
    jira: async (path): Promise<any> => {
      paths.push(path);
      if (path.endsWith("/changelog/bulkfetch")) return { issueChangeLogs: [] };
      if (path.endsWith("/watchers")) return { watchCount: 1, watchers: [{ accountId: "a", displayName: "Watcher" }] };
      if (path.endsWith("/remotelink")) return links.map((url) => ({ object: { url } }));
      throw new Error(`Unexpected read: ${path}`);
    },
  });
  const at = async (ms: number) => {
    clock.mockReturnValue(start + ms);
    cache.issueChanged();
    paths.length = 0;
    await cache.enrich();
    return paths.map((path) => path.split("/").at(-1));
  };
  expect(await at(0)).toEqual(["bulkfetch", "watchers", "remotelink"]);
  expect(await at(60_000)).toEqual([]);
  links = ["https://example.com/one", "https://example.com/two"];
  expect(await at(61_000)).toEqual(["remotelink"]);
  const data = () => JSON.parse(db.query<{ data: string }, []>("SELECT data FROM issue_properties").get()!.data);
  expect(data()).toMatchObject({ remoteLinks: links, watchers: [{ id: "a" }] });
  // The gap grows with the update's age (61s old: due 61s later), up to three minutes.
  expect(await at(120_000)).toEqual([]);
  expect(await at(123_000)).toEqual(["remotelink"]);
  expect(await at(246_500)).toEqual(["remotelink"]);
  expect(await at(400_000)).toEqual([]);
  expect(await at(427_000)).toEqual(["remotelink"]);
  // The last read inside the fifteen minutes is the last one.
  expect(await at(15 * 60_000 + 1_000)).toEqual(["remotelink"]);
  expect(await at(30 * 60_000)).toEqual([]);
  expect(data().watchers).toHaveLength(1);
});

function putIssue(issues: ReturnType<typeof issueStore>, key: string, updated = "2026-01-01", status = "todo") {
  issues.put({ key, slim: { key, status, updated }, full: { id: key, fields: { created: updated, watches: { watchCount: 0 } } } });
}

test("enrichment loads current payloads in ordered batches and accounts for deleted rows", async () => {
  using db = new Database(":memory:");
  const issues = issueStore(db);
  const keys = Array.from({ length: 1001 }, (_, i) => `TEST-${String(i).padStart(4, "0")}`);
  db.transaction(() => { for (const key of keys) putIssue(issues, key); })();
  const first = Promise.withResolvers<void>();
  const batches: string[][] = [];
  let pendingAtSecondBatch = -1;
  const cache = createPropertyCache({
    db, boards: () => [], maxAgeMs: 6 * 3600_000,
    jira: async (path, options): Promise<any> => {
      if (path.endsWith("/changelog/bulkfetch")) {
        batches.push(JSON.parse(options!.body as string).issueIdsOrKeys);
        if (batches.length === 1) await first.promise;
        else pendingAtSecondBatch = cache.pending;
        return { issueChangeLogs: [] };
      }
      if (path.endsWith("/remotelink")) return [];
      throw new Error(`Unexpected read: ${path}`);
    },
  });
  const running = cache.enrich();
  expect(cache.pending).toBe(1001);
  // Neither future payload may have been retained by the due scan.
  putIssue(issues, keys[500]!, "2026-02-01", "done");
  issues.remove(keys[501]!);
  issues.remove(keys[1000]!);
  // Current-batch mutations must not publish stale results or revive deleted rows.
  putIssue(issues, keys[0]!, "2026-02-01", "done");
  issues.remove(keys[1]!);
  first.resolve();
  await running;
  expect(batches).toEqual([keys.slice(0, 500), keys.slice(500, 1000).filter((key) => key !== keys[501])]);
  expect(pendingAtSecondBatch).toBe(500);
  expect(cache.pending).toBe(0);
  const properties = db.query<{ key: string; source_updated: string; data: string }, []>("SELECT key,source_updated,data FROM issue_properties").all();
  expect(properties).toHaveLength(997);
  expect(properties.find((row) => row.key === keys[500])).toMatchObject({ source_updated: "2026-02-01" });
  expect(JSON.parse(properties.find((row) => row.key === keys[500])!.data).status).toBe("done");
  for (const key of [keys[0], keys[1], keys[501], keys[1000]]) expect(properties.some((row) => row.key === key)).toBe(false);
  await cache.enrich();
  expect(cache.pending).toBe(0);
  expect(db.query<{ source_updated: string }, [string]>("SELECT source_updated FROM issue_properties WHERE key = ?").get(keys[0]!))
    .toEqual({ source_updated: "2026-02-01" });
});

test("a deferred links-only refresh preserves concurrent watchers and replaces link titles", async () => {
  using db = new Database(":memory:");
  const issues = issueStore(db);
  using clock = spyOn(Date, "now");
  const now = Date.parse("2026-12-04T10:02:00Z");
  clock.mockReturnValue(now);
  const updated = new Date(now - 120_000).toISOString();
  putIssue(issues, "TEST-1", updated);
  db.run("INSERT INTO issue_properties VALUES (?, ?, ?, ?)", ["TEST-1", updated, now - 90_000,
    JSON.stringify({ status: "todo", remoteLinks: ["https://old.example"], linkTitles: { "https://old.example": "Old" }, watchers: [] })]);
  const links = Promise.withResolvers<any>();
  const cache = createPropertyCache({
    db, boards: () => [], maxAgeMs: 6 * 3600_000,
    jira: async (path): Promise<any> => {
      expect(path).toBe("/rest/api/3/issue/TEST-1/remotelink");
      return links.promise;
    },
  });
  const running = cache.enrich();
  expect(cache.pending).toBe(1);
  cache.storeWatchers("TEST-1", { watchers: [{ id: "new", name: "New watcher" }], watchersComplete: true });
  links.resolve([{ object: { url: "https://new.example", title: "New" } }]);
  await running;
  expect(cache.pending).toBe(0);
  const row = db.query<{ data: string }, []>("SELECT data FROM issue_properties").get()!;
  expect(JSON.parse(row.data)).toMatchObject({ watchers: [{ id: "new" }], remoteLinks: ["https://new.example"], linkTitles: { "https://new.example": "New" } });
  expect(JSON.parse(row.data).linkTitles).toEqual({ "https://new.example": "New" });
});

for (const mutation of ["update", "delete"] as const) {
  test(`links-only refresh skips ${mutation === "update" ? "an update" : "a deletion"} during its request and a deleted queued row`, async () => {
    using db = new Database(":memory:");
    const issues = issueStore(db);
    using clock = spyOn(Date, "now");
    const now = Date.parse("2026-12-04T10:02:00Z");
    clock.mockReturnValue(now);
    const updated = new Date(now - 120_000).toISOString();
    for (const key of ["TEST-1", "TEST-2"]) {
      putIssue(issues, key, updated);
      db.run("INSERT INTO issue_properties VALUES (?, ?, ?, '{}')", [key, updated, now - 90_000]);
    }
    const links = Promise.withResolvers<any>();
    const paths: string[] = [];
    const cache = createPropertyCache({
      db, boards: () => [], maxAgeMs: 6 * 3600_000,
      jira: async (path): Promise<any> => { paths.push(path); return links.promise; },
    });
    const running = cache.enrich();
    expect(cache.pending).toBe(2);
    if (mutation === "update") putIssue(issues, "TEST-1", new Date(now).toISOString());
    else issues.remove("TEST-1");
    issues.remove("TEST-2");
    db.run("DELETE FROM issue_properties WHERE key = 'TEST-2'");
    links.resolve([{ object: { url: "https://stale.example" } }]);
    await running;
    expect(cache.pending).toBe(0);
    expect(paths).toEqual(["/rest/api/3/issue/TEST-1/remotelink"]);
    expect(db.query<{ data: string; synced: number }, []>("SELECT data,synced FROM issue_properties").all())
      .toEqual([{ data: "{}", synced: now - 90_000 }]);
  });
}
