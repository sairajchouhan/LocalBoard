import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { compareNatural } from "@localboard/shared/compare";
import { boardPageSql, type BoardPageRequest } from "./board-page";
import { issueStore } from "./issue-store";
import { projectProperty } from "./issue-projection";

const query: BoardPageRequest = { board: 1, statuses: [], offset: 0, limit: 3, descending: false };

test("SQLite board pages match enriched list ordering across pages, ties, statuses and overlaps", () => {
  using db = new Database(":memory:");
  const store = issueStore(db);
  const keys = ["APP-10", "APP-2", "APP-1", "A2-20", "A10-3", "A_B-2", "AB-1", "A-1"];
  keys.forEach((key, n) => {
    store.see(key, 1, 1);
    store.see(key, 2, 1);
    store.put({ key, slim: { key, summary: key, status: n % 2 ? "todo" : "done", rank: n < 3 ? "same" : n % 2 ? "😀" : "\ue000", updated: "2", description: "heavy" }, full: {} });
  });
  store.put({ key: "HIDDEN-1", slim: { key: "HIDDEN-1", status: "todo" }, full: {} });
  store.see("HIDDEN-1", 9, 1);
  db.query("INSERT INTO issue_properties VALUES (?, ?, ?, ?)").run("APP-2", "2", 1,
    JSON.stringify({ status: "enriched", watchers: [{ id: "u", name: "User" }], remoteLinks: ["https://example.com"], errors: ["partial"] }));
  for (const descending of [false, true]) {
    for (const statuses of [[], ["done"], ["done", "todo", "done"], ["enriched"], ["missing"]]) {
      const expected = store.propertyRows([2, 1]).map((row) => projectProperty(row).entry)
        .filter((i) => i.boards.includes(1) && (!statuses.length || statuses.includes(i.status)))
        .sort((a, b) => {
          const x = a.rank ?? "", y = b.rank ?? "";
          return (descending ? -1 : 1) * (x < y ? -1 : x > y ? 1 : 0) || compareNatural(a.key, b.key);
        });
      const first = store.boardPage([2, 1], { ...query, descending, statuses })!;
      const found = [...first.issues];
      for (let offset = 3; offset < expected.length + 3; offset += 3) {
        const page = store.boardPage([2, 1], { ...query, descending, statuses, offset, revision: first.revision })!;
        expect(page.total).toBe(expected.length);
        found.push(...page.issues);
      }
      expect(first.total).toBe(expected.length);
      expect(found.map((i) => i.key)).toEqual(expected.map((i) => i.key));
      expect(new Set(found.map((i) => i.key)).size).toBe(found.length);
      expect(found.every((i) => String(i.boards) === "2,1" && i.description === undefined)).toBe(true);
    }
  }
  const enriched = store.boardPage([2, 1], { ...query, statuses: ["enriched"] })!.issues[0]!;
  expect(enriched.watchers?.[0]?.id).toBe("u");
  expect(enriched.links).toEqual(["https://example.com"]);
  expect("errors" in enriched).toBe(false);
  expect(store.boardPage([1], { ...query, board: 9 })).toBeNull();
  const rev = store.revision().revision;
  store.see("APP-1", 1, 100);
  expect(store.revision().revision).toBe(rev);
  store.replaceSlim("APP-1", { key: "APP-1", status: "moved", rank: "a", updated: "3" });
  expect(store.boardPage([1], { ...query, revision: rev })).toBeNull();
  expect(store.boardPage([1], { ...query, statuses: ["moved"] })!.total).toBe(1);
  store.replaceSlim("APP-2", { key: "APP-2", status: "new", updated: "3" });
  expect(store.boardPage([1], { ...query, statuses: ["enriched"] })!.total).toBe(0);
  store.remove("APP-1");
  expect(store.boardPage([1], { ...query, statuses: ["moved"] })!.total).toBe(0);
  store.sweep(1, 101);
  expect(store.boardPage([1], query)!.total).toBe(0);
});

test("board pages validate bounds, migrate existing rows and use covering indexes for ordering", () => {
  using db = new Database(":memory:");
  const store = issueStore(db);
  db.transaction(() => {
    for (let i = 1; i <= 620; i++) {
      const key = `TEST-${i}`;
      store.put({ key, slim: { key, status: i % 2 ? "a" : "b", rank: "tie" }, full: {} });
      store.see(key, 1, 1);
    }
  })();
  expect(store.boardPage([1], { ...query, limit: 512 })!.issues).toHaveLength(512);
  expect(store.boardPage([1], { ...query, offset: 512, limit: 512 })!.issues).toHaveLength(108);
  for (const invalid of [{ limit: 513 }, { limit: 0 }, { offset: -1 }, { offset: 0.5 }, { board: 0 }, { statuses: [1] }, { descending: 0 }, { revision: 0 }, { revision: Infinity }]) {
    expect(store.boardPage([1], { ...query, ...invalid } as BoardPageRequest)).toBeNull();
  }
  for (const descending of [false, true]) {
    for (const count of [0, 1, 2]) {
      const params = count ? Array.from({ length: count }, (_, i) => [1, i ? "b" : "a"]).flat() : [1];
      const plan = db.query<{ detail: string }, (string | number)[]>(`EXPLAIN QUERY PLAN ${boardPageSql(count, descending)}`).all(...params, 3, 0);
      expect(plan.some((row) => row.detail.includes("COVERING INDEX board_pages_"))).toBe(true);
      expect(plan.some((row) => /TEMP B-TREE|SCAN issue_board_pages/.test(row.detail))).toBe(false);
    }
  }
  // Reopening the store does not duplicate projection rows or increment the revision.
  const revision = store.revision().revision;
  const reopened = issueStore(db);
  expect(reopened.boardPage([1], { ...query, revision })!.total).toBe(620);
  store.put({ key: "noncanonical-1", slim: { key: "noncanonical-1", status: "a" }, full: {} });
  store.see("noncanonical-1", 1, 1);
  expect(store.boardPage([1], query)).toBeNull();
});
