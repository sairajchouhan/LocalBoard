import { expect, test } from "bun:test";
import { duplicateStatus } from "./duplicate-status";
import type { Board, Status } from "./issue-model";

const board = (...statuses: Status[]): Board => ({ id: 1, name: "B", columns: statuses.map((s) => ({ name: s.name, statuses: [s] })) });
const todo = { id: "1", name: "To Do", category: "new" },
  done = { id: "2", name: "Done", category: "done" };

test("a duplicate closes into the Duplicate status, else a Canceled one, by name", () => {
  const duplicate = { id: "3", name: "Duplicate", category: "done" };
  for (const name of ["Canceled", "Cancelled", "Won't Do", "Won’t Do", "Declined"]) {
    const canceled = { id: "4", name, category: "done" };
    expect(duplicateStatus(board(todo, done, canceled))).toBe(canceled);
    expect(duplicateStatus(board(todo, canceled, done, duplicate))).toBe(duplicate);
  }
});

test("a done-category match wins over one the workflow leaves open", () => {
  const open = { id: "5", name: "Cancel requested", category: "indeterminate" },
    closed = { id: "6", name: "Canceled", category: "done" };
  expect(duplicateStatus(board(todo, open, closed, done))).toBe(closed);
});

test("a workflow with neither has none: Done, Closed and Resolved are never a duplicate's status", () => {
  const completed = ["Done", "Closed", "Resolved", "Complete"].map((name, i) => ({ id: `c${i}`, name, category: "done" }));
  expect(duplicateStatus(board(todo, ...completed))).toBeUndefined();
  expect(duplicateStatus(undefined)).toBeUndefined();
});
