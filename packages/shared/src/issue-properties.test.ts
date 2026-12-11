import { expect, test } from "bun:test";
import { canHaveParent } from "./issue-properties";

type Types = Record<string, { name: string; hierarchyLevel: number }[]>;
const site = (types?: Types, writable = true) => ({ writable, options: { types } });
const spr = { project: { key: "SPR" } };
const types: Types = {
  SPR: [
    { name: "Epic", hierarchyLevel: 1 },
    { name: "Task", hierarchyLevel: 0 },
    { name: "Sub-task", hierarchyLevel: -1 },
  ],
};

test("only a sub-task gets a parent-issue picker, and a local site keeps every issue's", () => {
  expect(canHaveParent(site(types), { ...spr, type: "Sub-task" })).toBe(true);
  expect(canHaveParent(site(types), { ...spr, type: "Task" })).toBe(false);
  expect(canHaveParent(site(types), { ...spr, type: "Epic" })).toBe(false);
  // The limit is Jira's: without writes, or before its type list loads, nesting stays free, as it always was.
  expect(canHaveParent(site(types, false), { ...spr, type: "Task" })).toBe(true);
  expect(canHaveParent(site(undefined), { ...spr, type: "Task" })).toBe(true);
});
