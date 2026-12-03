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
