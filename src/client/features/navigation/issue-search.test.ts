import { expect, test } from "bun:test";
import type { Issue } from "@/shared/issue-model";
import type { SearchTextLookup } from "@/shared/issue-search-text";
import { distinctJiraHits, matchIssues, matchesSearchFilters, toggleSearchValue, type SearchFilter } from "./issue-search";

function issue(key: string, fields: Partial<Issue> = {}): Issue {
  return {
    key, boards: [1], summary: key, status: "todo", labels: [], assignee: null, comments: 0,
    updated: "2026-11-01", resolved: null, ...fields,
  };
}

test("local search uses deferred descriptions and comments and honors text already on the issue", () => {
  const key = "TEST-1";
  const row = issue(key);
  const issues = new Map([[key, row]]);
  const text: SearchTextLookup = new Map([[key, ["Original description", "Original comment"]]]);
  expect(matchIssues(issues, "original description", "relevance", text)).toEqual([row]);
  expect(matchIssues(issues, '"original comment"', "relevance", text)).toEqual([row]);
  const edited = { ...row, description: "", commentText: "Edited comment" };
  issues.set(key, edited);
  expect(matchIssues(issues, "original", "relevance", text)).toEqual([]);
  expect(matchIssues(issues, "edited comment", "relevance", text)).toEqual([edited]);
});

test("assignee, epic and type intersect and use the mirrored issue hierarchy", () => {
  const epic = issue("TEST-1", { level: 1, type: "Epic", summary: "Release planning" });
  const task = issue("TEST-2", { parent: epic.key, type: "Task" });
  const child = issue("TEST-3", {
    parent: task.key, type: "Subtask", assignee: { id: "alex", name: "Alex" }, summary: "Verify plan",
  });
  const unrelated = issue("TEST-4", { type: "Subtask", assignee: { id: "alex", name: "Alex" }, summary: "Verify link" });
  const all = new Map([epic, task, child, unrelated].map((row) => [row.key, row]));
  const filters: SearchFilter[] = [
    { field: "assignee", values: ["alex"] },
    { field: "epic", values: [epic.key] },
    { field: "type", values: ["Subtask", "Bug"] },
  ];

  const local = new Map([...all].filter(([, row]) => matchesSearchFilters(row, filters, () => "Todo", (key) => all.get(key))));
  expect(matchIssues(local, "verify")).toEqual([child]);
  expect(matchesSearchFilters(epic, [filters[1]!], () => "Todo", (key) => all.get(key))).toBe(true);
});

test("filter exclusions include issues where the property has no value", () => {
  const row = issue("TEST-1");
  const filters: SearchFilter[] = [{ field: "assignee", values: ["alex"], op: "isNot" }];
  expect(matchesSearchFilters(row, filters, () => "Todo", () => undefined)).toBe(true);
  expect(toggleSearchValue(filters, "assignee", "priya")).toEqual([
    { field: "assignee", values: ["alex", "priya"], op: "isNot" },
  ]);
  expect(toggleSearchValue(filters, "assignee", "alex")).toEqual([]);
});

test("remote deduplication keeps Jira's order without repeating a shown or returned key", () => {
  const first = { key: "FAR-1", summary: "First response" };
  const second = { key: "FAR-2", summary: "Second response" };
  expect(distinctJiraHits([
    { key: "TEST-1", summary: "Mirrored issue" }, first, second, { ...first, summary: "Duplicate" },
  ], ["TEST-1"])).toEqual([first, second]);
});
