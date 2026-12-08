import { expect, spyOn, test } from "bun:test";
import { Database } from "bun:sqlite";
import { issueStore } from "./issue-store";
import { propertyFeed } from "./property-feed";

function fixture(db: Database) {
  const store = issueStore(db);
  let boards = [1, 2];
  const feed = propertyFeed({
    store, boards: () => boards, read: (run) => db.transaction(run)(),
    pending: () => 0, sync: () => ({ errors: [], syncing: [] }),
  });
  const put = (key: string, summary = key) => store.put({ key, slim: { key, summary, updated: "1" }, full: {} });
  return {
    store, feed, put,
    configure(ids: number[]) {
      boards = ids;
      feed.configure();
    },
  };
}

test("an unchanged poll reads no issue rows and a board's seen timestamp does not advance the cursor", () => {
  using db = new Database(":memory:");
  const { store, feed, put } = fixture(db);
  expect(store.revision().revision).toBe(1);
  put("TEST-1");
  store.see("TEST-1", 1, 1);
  const { revision } = feed.issues();
  using rows = spyOn(store, "propertyRows");
  using changes = spyOn(store, "propertyChanges");
  store.see("TEST-1", 1, 2);
  put("TEST-1");

  const unchanged = feed.poll(revision);
  expect(unchanged).toEqual({
    kind: "unchanged", revision,
    progress: { total: 1, pending: 1, completed: 0, errors: 0 },
    sync: { errors: [], syncing: [] },
  });
  expect(JSON.stringify(unchanged).length).toBeLessThan(160);
  expect(rows).not.toHaveBeenCalled();
  expect(changes).not.toHaveBeenCalled();
});

test("deltas project only changed keys with their current membership and PR fields", () => {
  using db = new Database(":memory:");
  const { store, feed, put } = fixture(db);
  put("TEST-1");
  put("TEST-2");
  const { revision } = feed.issues();
  using rows = spyOn(store, "propertyRows");
  store.see("TEST-1", 2, 1);
  store.replaceSlim("TEST-1", { key: "TEST-1", summary: "Edited", updated: "1", prCount: 1, prNumber: 42 });

  const delta = feed.poll(revision);
  expect(delta.revision).toBeGreaterThan(revision);
  expect(delta).toMatchObject({
    kind: "delta",
    entries: { "TEST-1": { summary: "Edited", boards: [2], prCount: 1, prNumber: 42 } },
    removed: [],
    progress: { total: 2, pending: 2, completed: 0, errors: 0 },
  });
  if (delta.kind === "delta") expect(Object.keys(delta.entries)).toEqual(["TEST-1"]);
  expect(rows).not.toHaveBeenCalled();
});

test("a deletion survives reopening the store, and a later recreation supersedes the tombstone", () => {
  using db = new Database(":memory:");
  const { store, feed, put } = fixture(db);
  put("TEST-1");
  const { revision } = feed.issues();
  const rolledBack = db.transaction(() => store.remove("TEST-1"));
  db.run("BEGIN");
  rolledBack();
  db.run("ROLLBACK");
  expect(feed.poll(revision).kind).toBe("unchanged");
  store.remove("TEST-1");

  using reopenedDb = Database.deserialize(db.serialize());
  const reopened = fixture(reopenedDb);
  const deletion = reopened.feed.poll(revision);
  expect(deletion).toMatchObject({ kind: "delta", entries: {}, removed: ["TEST-1"], progress: { total: 0 } });
  expect(deletion.revision).toBeGreaterThan(revision);
  reopened.put("TEST-1", "Back");
  expect(reopened.feed.poll(revision)).toMatchObject({
    kind: "delta", removed: [], entries: { "TEST-1": { summary: "Back" } },
  });
});

test("missing, zero, future and expired cursors get a snapshot", () => {
  using db = new Database(":memory:");
  const { store, feed, put, configure } = fixture(db);
  configure([1, 2]);
  put("APP-1");
  store.see("APP-1", 1, 1);
  store.see("APP-1", 2, 1);
  const previous = feed.poll().revision;
  configure([2]);
  const current = store.revision().revision;
  expect(current).toBeGreaterThan(previous);
  for (const after of [undefined, 0, current + 1, previous, NaN]) {
    expect(feed.poll(after)).toMatchObject({
      kind: "snapshot", revision: current, entries: { "APP-1": { boards: [2] } },
    });
  }
});

test("issues() caches its serialized boot payload per revision and invalidates on writes or board changes", () => {
  using db = new Database(":memory:");
  const store = issueStore(db);
  let boards = [1];
  const cacheEvents: boolean[] = [];
  const feed = propertyFeed({
    store,
    boards: () => boards,
    read: (run) => db.transaction(run)(),
    pending: () => 0,
    sync: () => ({ errors: [], syncing: [] }),
    onBootCache: (hit) => cacheEvents.push(hit),
  });
  store.put({ key: "BOOT-1", slim: { key: "BOOT-1", summary: "Initial", updated: "1" }, full: {} });
  store.see("BOOT-1", 1, 1);

  const first = feed.issues();
  using rows = spyOn(store, "propertyRows");
  const second = feed.issues();
  expect(second).toBe(first);
  expect(rows).not.toHaveBeenCalled();
  expect(cacheEvents).toEqual([false, true]);

  store.replaceSlim("BOOT-1", { key: "BOOT-1", summary: "Updated", updated: "2" });
  const third = feed.issues();
  expect(third.revision).toBeGreaterThan(first.revision);
  expect(third.body).toContain("Updated");
  expect(cacheEvents).toEqual([false, true, false]);

  boards = [1, 2];
  feed.configure();
  const fourth = feed.issues();
  expect(fourth).not.toBe(third);
  expect(cacheEvents).toEqual([false, true, false, false]);
});
