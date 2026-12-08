import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { createWriteJournal, WriteIdentityConflict, type WriteSubmission } from "./write-journal";

const journals: ReturnType<typeof createWriteJournal>[] = [];
afterEach(async () => { for (const journal of journals.splice(0)) await journal.stop(); });
const input: WriteSubmission = { kind: "ops", key: "TEST-1", ops: [{ op: "fields", fields: { summary: "Saved" } }], settle: true, resend: false };
const db = () => new Database(":memory:");
const open = (options: Parameters<typeof createWriteJournal>[0]) => {
  const journal = createWriteJournal(options); journals.push(journal); return journal;
};

test("a durable acceptance can be replayed after the executor is replaced, with no browser", async () => {
  using store = db();
  const first = open({ db: store, scope: "work", canWrite: () => false, execute: async () => { throw new Error("must not run"); } });
  expect(first.submit("one", input)?.state).toBe("pending");
  await first.stop();
  let mutations = 0;
  const next = open({ db: store, scope: "work", canWrite: () => true, execute: async () => { mutations++; return { key: "TEST-1" }; } });
  await next.drain();
  next.submit("one", input);
  await next.drain();
  expect(mutations).toBe(1);
  expect(next.status("one")).toEqual({ state: "completed", id: "one", result: { key: "TEST-1" } });
  expect(() => next.submit("one", { ...input, key: "TEST-2" })).toThrow(WriteIdentityConflict);
});

test("retry preserves issue order without blocking another issue, and an accepted upload keeps its bytes", async () => {
  using store = db(); let time = 0; let attempts = 0;
  const applied: string[] = [];
  const journal = open({ db: store, scope: "one", canWrite: () => true, now: () => time, retryMs: 10,
    execute: async (job, bytes) => {
      if (job.key === "TEST-1" && attempts++ === 0) return { retry: true };
      if (job.kind === "upload") expect([...bytes ?? []]).toEqual([1, 2, 3]);
      applied.push(job.key); return {};
    } });
  journal.submit("a", input);
  journal.submit("b", input);
  journal.submit("c", { kind: "upload", key: "TEST-2", client: "blob", name: "x.txt", type: "text/plain", digest: "123" }, new Uint8Array([1, 2, 3]));
  await journal.drain();
  expect(applied).toEqual(["TEST-2"]);
  expect(journal.pending().map(j => j.id)).toEqual(["a", "b"]);
  time = 10; await journal.drain();
  expect(applied).toEqual(["TEST-2", "TEST-1", "TEST-1"]);
  expect(store.query<{ bytes: null }, []>("SELECT bytes FROM write_jobs WHERE id='c'").get()?.bytes).toBeNull();
});

test("the same request ID in a different account cannot retrieve or execute another account's job", async () => {
  using store = db(); const done: string[] = [];
  const one = open({ db: store, scope: "site/account-one", canWrite: () => true, execute: async () => { done.push("one"); return { key: "ONE-1" }; } });
  const two = open({ db: store, scope: "site/account-two", canWrite: () => true, execute: async () => { done.push("two"); return { key: "TWO-1" }; } });
  one.submit("same", input);
  expect(two.status("same")).toBeUndefined();
  two.submit("same", input);
  await one.drain(); await two.drain();
  expect(done).toEqual(["one", "two"]);
  expect(two.status("same")).toMatchObject({ result: { key: "TWO-1" } });
});

test("a dependent request accepted before its create waits, then uses the durable alias after restart", async () => {
  using store = db(); const calls: WriteSubmission[] = [];
  const execute = async (job: WriteSubmission) => {
    calls.push(job);
    return job.kind === "ops" && job.ops[0]?.op === "create"
      ? { key: "TEST-90", created: { "TEST-NEW1": "TEST-90" } } : { key: job.key };
  };
  const first = open({ db: store, scope: "one", canWrite: () => true, execute });
  first.submit("dependent", { ...input, key: "TEST-NEW1" });
  await first.drain(); expect(calls).toHaveLength(0);
  first.submit("create", { ...input, key: "TEST-NEW1", ops: [{ op: "create", fields: { summary: "New", project: "TEST" }, client: "one" }] });
  await first.drain(); await first.stop();
  const next = open({ db: store, scope: "one", canWrite: () => true, execute });
  await next.drain();
  expect(calls.map(job => job.key)).toEqual(["TEST-NEW1", "TEST-90"]);
  expect(next.status("dependent")).toMatchObject({ result: { key: "TEST-90", created: { "TEST-NEW1": "TEST-90" } } });
});

test("restoring a Jira comment rekeys already-queued replies, while future replies keep their original thread", async () => {
  using store = db(); const parents: (string | undefined)[] = [];
  const journal = open({ db: store, scope: "one", canWrite: () => true, execute: async job => {
    if (job.kind !== "ops") return {};
    const op = job.ops[0];
    if (op?.op === "comment" && op.ref === "5") return { created: { "5": "99" } };
    if (op?.op === "comment") parents.push(op.parentId);
    return {};
  } });
  const comment: WriteSubmission = { ...input, ops: [{ op: "comment", ref: "5", body: { type: "doc", version: 1, content: [] } }] };
  journal.submit("restore", comment);
  const reply: WriteSubmission = { ...input, ops: [{ op: "comment", ref: "local-reply", parentId: "5", body: { type: "doc", version: 1, content: [] } }] };
  journal.submit("waiting-reply", reply);
  await journal.drain();
  journal.submit("later-reply", reply);
  await journal.drain();
  expect(parents).toEqual(["99", "5"]);
});

test("compact prunes old completed jobs while keeping recent completed and pending jobs", async () => {
  using store = db();
  let clock = 1_000_000;
  let allow = true;
  const journal = open({
    db: store,
    scope: "one",
    now: () => clock,
    canWrite: () => true,
    execute: async () => (allow ? { key: "TEST-2" } : { error: "offline", retry: true }),
  });
  journal.submit("old-done", input);
  await journal.drain();
  clock += 8 * 24 * 60 * 60 * 1000;
  journal.submit("fresh-done", input);
  await journal.drain();
  allow = false;
  journal.submit("still-pending", input);
  await journal.drain();
  // Auto-compaction already pruned old-done when fresh-done drained 8 days later.
  expect(journal.status("old-done")).toBeUndefined();
  expect(journal.status("fresh-done")).toMatchObject({ state: "completed" });
  expect(journal.status("still-pending")).toMatchObject({ state: "pending" });
  // Explicit compact with a tighter retention window prunes fresh-done but never pending jobs.
  clock += 1000;
  expect(journal.compact(500)).toBe(1);
  expect(journal.status("fresh-done")).toBeUndefined();
  expect(journal.status("still-pending")).toMatchObject({ state: "pending" });
});
