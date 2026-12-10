import { expect, test } from "bun:test";
import { boardColumns, boardIssues, boardView, defaultPreferences, sprintPreferences, sprintScope } from "./view-model";
import type { Board, Issue } from "./issue-model";

const board: Board = {
  id: 1, name: "Delivery",
  columns: [{ name: "Todo", statuses: [{ id: "todo", name: "Todo", category: "new" }] },
    { name: "Done", statuses: [{ id: "done", name: "Done", category: "done" }] }],
  sprints: [
    { id: 1, originBoardId: 1, state: "closed", name: "Previous" },
    { id: 2, originBoardId: 1, state: "active", name: "Now" },
    { id: 3, originBoardId: 1, state: "future", name: "Next" },
    { id: 4, originBoardId: 1, state: "future", name: "Empty future sprint" },
  ],
};
const issue = (key: string, status: string, sprintIds: number[]): Issue => ({
  key, summary: key, boards: [1], status, sprintIds, updated: "", resolved: null, assignee: null, labels: [], comments: 0,
  rank: key,
});
const issues = [issue("A", "done", [1, 2]), issue("B", "todo", [3]), issue("C", "todo", [1]), issue("D", "done", [])];

test("backlog planning includes empty future sections, ranked open work, and rolled-over issues", () => {
  const prefs = sprintPreferences(board, { ...defaultPreferences(), scope: "backlog" });
  const { visible } = boardIssues(issues, board, prefs, false, "", "");
  expect(boardColumns(visible, board, prefs, issues).map(({ name, issues }) => [name, issues.map(({ key }) => key)])).toEqual([
    ["Next", ["B"]], ["Empty future sprint", []], ["Backlog", ["C"]],
  ]);
});

test("active and closed sprint views use membership, including done and rolled-over issues", () => {
  const list = (scope: typeof prefs.scope) => boardIssues(issues, board, { ...prefs, scope }, false, "", "").visible.map(({ key }) => key).sort();
  const prefs = defaultPreferences();
  expect(list("active")).toEqual(["A"]);
  expect(list(sprintScope(1))).toEqual(["A", "C"]);
  expect(list("all")).toEqual(["A", "B", "C", "D"]);
  expect(boardIssues(issues, { ...board, sprints: [] }, { ...prefs, scope: "active" }, false, "", "").visible).toEqual([]);
});

test("the backlog's board view is the same object while its inputs are, so store selectors settle", () => {
  const prefs = { ...defaultPreferences(), scope: "backlog" as const };
  expect(sprintPreferences(board, prefs)).toBe(sprintPreferences(board, prefs));
  const state = { boards: [board], board: 1, issues: new Map(issues.map((i) => [i.key, i])), preferences: { 1: prefs }, mine: false, query: "" } as any;
  const first = boardView(state, "me");
  expect(first?.columns.map(({ name }) => name)).toEqual(["Next", "Empty future sprint", "Backlog"]);
  expect(boardView(state, "me")).toBe(first);
});
