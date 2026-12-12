import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { issueStore } from "./issue-store";
import { localSearch } from "./local-search";
import type { Issue } from "@localboard/shared/issue-model";
import type { LocalSearchRequest } from "@localboard/shared/local-search";

function fixture(n = 160) {
  const db = new Database(":memory:");
  const store = issueStore(db);
  for (let i = 1; i <= n; i++) {
    const issue: Issue = {
      key: `TEST-${i}`, boards: [1], summary: i % 2 ? "Publish build" : "Other issue",
      description: "Deployment verification", commentText: "Canary ok", status: "todo", labels: ["ui"],
      assignee: { id: "alex", name: "Alex Example" }, comments: 0, resolved: null,
      updated: String(i).padStart(5, "0"), created: String(n - i).padStart(5, "0"),
    };
    store.put({ key: issue.key, slim: issue, full: {} });
    store.see(issue.key, i === n ? 2 : 1, 1);
  }
  const query = (patch: Partial<LocalSearchRequest> = {}): LocalSearchRequest => ({
    q: "", ordering: "relevance", filters: [], revision: store.revision().revision, ...patch,
  });
  return { db, store, query };
}

test("local SQLite search returns only the top 50 visible keys and shares phrase, assignee, filter and ordering behavior", async () => {
  const { db, store, query } = fixture();
  try {
    const run = (patch: Partial<LocalSearchRequest>) => localSearch(store, [1], query(patch), new AbortController().signal);
    const result = await run({ q: '"build\\ndeployment" @alex'.replace('\\n', '\n'), filters: [{ field: "labels", values: ["ui"] }] });
    expect(result?.keys).toEqual(Array.from({ length: 50 }, (_, i) => `TEST-${159 - i * 2}`));
    expect(Object.keys(result!)).toEqual(["revision", "keys"]);
    expect((await run({ q: "canary", ordering: "createdAt" }))?.keys).toEqual(Array.from({ length: 50 }, (_, i) => `TEST-${i + 1}`));
    expect((await run({ q: "test12" }))?.keys).toEqual(["TEST-12"]);
    expect((await run({ filters: [{ field: "labels", values: ["ui"], op: "isNot" }] }))?.keys).toEqual([]);
    expect(await run({ filters: [{ field: "status", values: ["Todo"] }] })).toBeNull();
    expect(await run({ filters: [{ field: "epic", values: ["TEST-1"] }] })).toBeNull();
  } finally { db.close(); }
});

test("search yields between bounded batches and discards canceled or revised mirrors", async () => {
  const { db, store, query } = fixture();
  try {
    const controller = new AbortController();
    let yields = 0;
    expect(await localSearch(store, [1], query(), controller.signal, async () => { yields++; controller.abort(); })).toBeNull();
    expect(yields).toBe(1);
    const stale = query();
    expect(await localSearch(store, [1], stale, new AbortController().signal, async () => {
      store.replaceSlim("TEST-1", { key: "TEST-1", summary: "Changed", updated: "99999" });
    })).toBeNull();
    expect(await localSearch(store, [1], stale, new AbortController().signal)).toBeNull();
  } finally { db.close(); }
});

test("ties at the result cutoff require renderer fallback, while strict ordering remains safe", async () => {
  const { db, store, query } = fixture(52);
  try {
    const run = () => localSearch(store, [1], query(), new AbortController().signal);
    expect((await run())?.keys.length).toBe(50);
    const row = JSON.parse(store.propertyRows([1]).find(({ key }) => key === "TEST-2")!.slim);
    store.replaceSlim("TEST-2", { ...row, updated: "00001" });
    expect(await run()).toBeNull();
  } finally { db.close(); }
});
