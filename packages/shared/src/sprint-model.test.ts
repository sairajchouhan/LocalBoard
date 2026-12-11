import { expect, test } from "bun:test";
import type { Board, Issue, Sprint } from "./issue-model";
import { burnUp, daysLeft, sprintCapacity, sprintChoices, sprintDateError, sprintRange, sprintStatus, sprintTotals } from "./sprint-model";

const at = (iso: string) => new Date(iso).getTime();
const now = at("2026-12-10T12:00:00");
const sprints: Sprint[] = [
  { id: 1, originBoardId: 1, state: "closed", name: "Old", startDate: "2026-11-02T09:00:00", endDate: "2026-11-16T09:00:00", completeDate: "2026-11-16T10:00:00" },
  { id: 2, originBoardId: 1, state: "active", name: "Now", startDate: "2026-12-07T09:00:00", endDate: "2026-12-18T09:00:00" },
  { id: 3, originBoardId: 1, state: "future", name: "Next" },
  { id: 4, originBoardId: 1, state: "future", name: "Later" },
];
const board: Board = {
  id: 1, name: "Delivery", sprints, estimation: { fieldId: "customfield_1", name: "Story Points" },
  columns: [
    { name: "Todo", statuses: [{ id: "todo", name: "Todo", category: "new" }] },
    { name: "Doing", statuses: [{ id: "doing", name: "Doing", category: "indeterminate" }] },
    { name: "Done", statuses: [{ id: "done", name: "Done", category: "done" }] },
  ],
};
const issue = (key: string, status: string, sprintIds: number[], points: number, extra: Partial<Issue> = {}): Issue => ({
  key, summary: key, boards: [1], status, sprintIds, updated: "", resolved: null, assignee: null, labels: [], comments: 0,
  estimatesByField: { customfield_1: points }, ...extra,
});

test("a sprint's dates read as Linear's arrow range, with a year only outside this year", () => {
  expect(sprintRange(sprints[1]!, now)).toBe("Dec 7 → Dec 18");
  expect(sprintRange({ ...sprints[1]!, endDate: "2027-01-04T09:00:00" }, now)).toBe("Dec 7 → Jan 4, 2027");
  expect(sprintRange(sprints[2]!, now)).toBeUndefined();
  expect(sprintRange(sprints[0]!, now)).toBe("Nov 2 → Nov 16");
  expect(daysLeft(sprints[1]!, now)).toBe(8);
  expect(daysLeft({ ...sprints[1]!, endDate: "2026-12-03T12:00:00" }, now)).toBe(-7);
});

test("a sprint completed before its planned start keeps its planned range, never a backwards one", () => {
  const ahead = { ...sprints[0]!, startDate: "2026-12-12T09:00:00", endDate: "2026-12-25T09:00:00", completeDate: "2026-12-11T10:00:00" };
  expect(sprintRange(ahead, now)).toBe("Dec 12 → Dec 25");
  // Completed inside its dates: the day it was completed, as before.
  expect(sprintRange({ ...ahead, startDate: "2026-12-01T09:00:00", completeDate: "2026-12-11T10:00:00" }, now)).toBe("Dec 1 → Dec 11");
});

test("a date range errors only while its end is not after its start", () => {
  expect(sprintDateError("2026-12-26T00:00:00.000Z", "2026-12-25T00:00:00.000Z")).toBe("End date must be after the start date.");
  expect(sprintDateError("2026-12-12T00:00:00.000Z", "2026-12-25T00:00:00.000Z")).toBeUndefined();
  expect(sprintDateError(undefined, "2026-12-25T00:00:00.000Z")).toBeUndefined();
});

test("status words and the picker's one shared list", () => {
  expect(sprints.map((sprint) => sprintStatus(board, sprint))).toEqual(["Completed", "Current", "Upcoming", "Planned"]);
  expect(sprintChoices(board).map(({ name }) => name)).toEqual(["No sprint", "Now", "Next", "Later"]);
});

test("totals count points, and a closed sprint reads as it was completed", () => {
  const issues = [
    issue("A", "done", [2], 5, { resolved: "2026-12-08T10:00:00", started: "2026-12-07T10:00:00" }),
    issue("B", "doing", [2], 3, { started: "2026-12-09T10:00:00" }),
    issue("C", "todo", [2], 2),
    // Rolled over from Old unfinished and completed in Now: completed in Now, started in Old.
    issue("D", "done", [1, 2], 1, { resolved: "2026-12-09T10:00:00" }),
    issue("E", "done", [1], 8, { resolved: "2026-11-10T10:00:00" }),
  ];
  expect(sprintTotals(board, sprints[1]!, issues)).toEqual({ unit: "points", scope: 11, started: 3, completed: 6, issues: 4 });
  expect(sprintTotals(board, sprints[0]!, issues)).toEqual({ unit: "points", scope: 9, started: 1, completed: 8, issues: 2 });
  expect(sprintTotals({ ...board, estimation: undefined }, sprints[1]!, issues)).toMatchObject({ unit: "issues", scope: 4, completed: 2 });
  expect(sprintCapacity(board, issues)).toBe(8);
  expect(sprintCapacity({ ...board, sprints: sprints.slice(1) }, issues)).toBeUndefined();
});

test("capacity averages the sprints that completed work, not empty ones that turn scope into four-digit ratios", () => {
  const closed = (id: number, completeDate: string): Sprint => ({
    id, originBoardId: 1, state: "closed", name: `S${id}`, startDate: "2026-11-02T09:00:00", endDate: "2026-11-16T09:00:00", completeDate,
  });
  const sprintBoard = {
    ...board,
    sprints: [closed(10, "2026-11-16T10:00:00"), closed(11, "2026-11-23T10:00:00"), closed(12, "2026-11-30T10:00:00")],
  };
  const issues = [issue("A", "todo", [10], 5), issue("B", "todo", [11], 3), issue("C", "todo", [12], 2)];
  // Two of the three closed sprints completed nothing: the one that did is the whole sample.
  const worked = issues.map((i) => (i.sprintIds?.[0] === 10 ? { ...i, status: "done", resolved: "2026-11-10T10:00:00" } : i));
  expect(sprintCapacity(sprintBoard, worked)).toBe(5);
  expect(sprintCapacity(sprintBoard, issues)).toBeUndefined();
});

test("the burn-up stacks started on completed through today, with a target flat over the weekend", () => {
  const issues = [
    issue("A", "done", [2], 5, { resolved: "2026-12-08T10:00:00", started: "2026-12-07T10:00:00" }),
    issue("B", "doing", [2], 3, { started: "2026-12-09T10:00:00" }),
    issue("C", "todo", [2], 2, { created: "2026-12-09T08:00:00" }),
  ];
  const graph = burnUp(board, sprints[1]!, issues, now)!;
  // Mon Dec 7 .. Fri Dec 18, with Sat 12 and Sun 13.
  expect(graph.days).toHaveLength(12);
  expect(graph.weekend.map(Number).join("")).toBe("000001100000");
  // Through today (Thu Dec 10).
  expect(graph.scope).toEqual([8, 8, 10, 10]);
  expect(graph.completed).toEqual([0, 5, 5, 5]);
  expect(graph.started).toEqual([5, 0, 3, 3]);
  expect(graph.target[0]).toBe(0);
  expect(graph.target.at(-1)).toBe(10);
  // Saturday to Monday holds still: the step into Sunday and Monday comes from weekend days.
  expect(graph.target[6]).toBe(graph.target[7]);
  expect(graph.target[7]).toBe(graph.target[5]! + 0);
  expect(burnUp(board, sprints[2]!, issues, now)).toBeUndefined();
});
