import { expect, test } from "bun:test";
import type { Board, Issue } from "@/shared/issue-model";
import { progressOf } from "@/shared/progress";
import { epicRows } from "./epic-rows";

const board: Board = {
  id: 1,
  name: "Board",
  columns: [
    { name: "Todo", statuses: [{ id: "todo", name: "Todo", category: "new" }] },
    { name: "Done", statuses: [{ id: "done", name: "Done", category: "done" }] },
  ],
};
const issue = (key: string, patch: Partial<Issue> = {}): Issue => ({
  key,
  boards: [1],
  summary: key,
  status: "todo",
  assignee: null,
  labels: [],
  comments: 0,
  updated: "2026-11-06T10:00:00Z",
  resolved: null,
  ...patch,
});
const epic = (key: string, summary: string, patch: Partial<Issue> = {}) =>
  issue(key, { summary, type: "Epic", level: 1, ...patch });

test("epics list open ones first by title, each with its progress at every level and its issues' milestones", () => {
  const issues = new Map(
    [
      epic("E-1", "Zeta"),
      epic("E-2", "Alpha"),
      epic("E-3", "Shipped", { status: "done" }),
      issue("T-1", { parent: "E-1", parentLevel: 1, status: "done", milestones: [{ id: "10", name: "1.0" }] }),
      issue("T-2", { parent: "E-1", parentLevel: 1, milestones: [{ id: "20", name: "2.0" }] }),
      issue("S-1", { parent: "T-2", type: "Subtask", level: -1, status: "done", milestones: [{ id: "10", name: "1.0" }] }),
      issue("T-3"),
    ].map((i) => [i.key, i]),
  );
  const rows = epicRows(issues, [board]);
  expect(rows.map((r) => [r.epic.key, r.done])).toEqual([
    ["E-2", false],
    ["E-1", false],
    ["E-3", true],
  ]);
  const zeta = rows.find((r) => r.epic.key === "E-1")!;
  expect(zeta.progress).toEqual({ done: 2, total: 3 });
  expect(progressOf(zeta.progress).percent).toBe("67%");
  expect(zeta.milestones).toEqual([
    { id: "10", name: "1.0" },
    { id: "20", name: "2.0" },
  ]);
  expect(rows.find((r) => r.epic.key === "E-2")).toMatchObject({ progress: { done: 0, total: 0 }, milestones: [] });
});
