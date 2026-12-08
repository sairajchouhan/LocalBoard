import { describe, expect, mock, test } from "bun:test";
import { Database } from "bun:sqlite";
import { issueStore } from "./issue-store";
import { readWholeBoard, saveBoardPage } from "./board-sync";

test("only current board members from an incremental page skip projection and the issue update", () => {
  using db = new Database(":memory:");
  const store = issueStore(db);
  const old = { key: "TEST-1", fields: { updated: "2026-01-01" } };
  const saveContent = mock((raw: typeof old) => store.put({
    key: raw.key, slim: { key: raw.key, updated: raw.fields.updated }, full: raw,
  }));
  saveContent(old);
  store.see(old.key, 1, 1);
  saveContent.mockClear();
  const writer = { see: store.see, updated: store.updated, saveContent };
  const save = (board: number, seen: number, skipUnchanged = true, issue = old) =>
    saveBoardPage(writer, [issue], { board, seen, skipUnchanged });
  const changes = () => db.query<{ total: number }, []>("SELECT total_changes() AS total").get()?.total;
  const before = changes() ?? 0;

  expect(save(1, 2)).toEqual([]);
  expect(changes()).toBe(before + 1);
  expect(save(1, 2)).toEqual([]);
  expect(changes()).toBe(before + 1);
  expect(db.query("SELECT seen FROM issue_boards WHERE board = 1").get()).toEqual({ seen: 2 });
  expect(saveContent).not.toHaveBeenCalled();

  expect(save(1, 3, false)).toEqual([]);
  expect(save(2, 4)).toEqual([old.key]);
  expect(save(1, 5, true, { ...old, fields: { updated: "2026-01-02" } })).toEqual([old.key]);
  expect(saveContent).toHaveBeenCalledTimes(3);
  expect(store.updated(old.key)).toBe("2026-01-02");
});

const cols = async () => ({ id: 1, name: "Engineering", columns: [{ name: "In Progress", statuses: [] }] });

describe("readWholeBoard", () => {
  test("shows priority active issues immediately before streaming the remaining pages", async () => {
    const events: string[] = [];
    const saved: string[] = [];
    const progress = await readWholeBoard({
      priorityFirstPage: async () => {
        events.push("priority");
        return { issues: ["ACT-1", "ACT-2"], total: 2 };
      },
      page: async (startAt) => {
        events.push(`page:${startAt}`);
        if (startAt === 0) return { issues: ["ACT-2", "DONE-3"], total: 4 };
        return { issues: ["DONE-2", "DONE-1"], total: 4 };
      },
      columns: cols,
      save: (issues) => saved.push(...(issues as string[])),
      shown: (_config, p) => events.push(`shown:${p.loaded}/${p.total}`),
      landed: (p) => events.push(`landed:${p.loaded}/${p.total}`),
      pageSize: 2,
      parallel: 2,
    });

    expect(events[0]).toBe("priority");
    expect(events[1]).toBe("shown:2/2");
    expect(events).toContain("page:0");
    expect(events).toContain("page:2");
    expect(saved).toEqual(["ACT-1", "ACT-2", "ACT-2", "DONE-3", "DONE-2", "DONE-1"]);
    expect(progress).toEqual({ loaded: 4, total: 4 });
  });

  test("falls back to page(0) before shown when priorityFirstPage returns no active issues", async () => {
    const events: string[] = [];
    const progress = await readWholeBoard({
      priorityFirstPage: async () => ({ issues: [], total: 0 }),
      page: async (startAt) => {
        events.push(`page:${startAt}`);
        return { issues: ["DONE-2", "DONE-1"], total: 2 };
      },
      columns: cols,
      save: () => {},
      shown: (_config, p) => events.push(`shown:${p.loaded}/${p.total}`),
      pageSize: 2,
      parallel: 2,
    });

    expect(events).toEqual(["page:0", "shown:2/2"]);
    expect(progress).toEqual({ loaded: 2, total: 2 });
  });
});
