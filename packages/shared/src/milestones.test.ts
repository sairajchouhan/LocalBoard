import { describe, expect, test } from "bun:test";
import { milestoneChoices } from "./board-catalog";
import type { Board, Issue, JiraOptions } from "./issue-model";
import { milestoneSummaries, versionById } from "./milestones";
import { progressOf } from "./progress";
import { buckets, draftForGroup, parsePreferences } from "./view-model";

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
  project: { key: "A", name: "A" },
  ...patch,
});
const v1 = { id: "10", name: "1.0" },
  v2 = { id: "20", name: "2.0" };
const options: JiraOptions = {
  priorities: [],
  users: [],
  labels: [],
  versions: {
    A: [
      { ...v1, releaseDate: "2026-12-05", released: false },
      { ...v2, startDate: "2027-01-01" },
      { id: "30", name: "0.9", released: true, archived: true },
    ],
  },
};
const issues = [
  issue("A-1", { milestones: [v1] }),
  issue("A-2", { milestones: [v1, v2], status: "done" }),
  issue("A-3", { status: "done" }),
  issue("A-4"),
];

describe("progress", () => {
  test("is the share done in whole percent, and 0% with nothing to do", () => {
    expect(progressOf({ done: 1, total: 3 })).toEqual({ value: 1 / 3, percent: "33%", total: 3 });
    expect(progressOf({ done: 2, total: 2 })).toEqual({ value: 1, percent: "100%", total: 2 });
    expect(progressOf(undefined)).toEqual({ value: 0, percent: "0%", total: 0 });
  });
});

describe("milestone grouping", () => {
  test("an issue sits in each of its milestones, one with none in No milestone, last", () => {
    const groups = buckets(issues, "milestone", board);
    expect(groups.map((g) => [g.id, g.name, g.issues.map((i) => i.key)])).toEqual([
      ["10", "1.0", ["A-1", "A-2"]],
      ["20", "2.0", ["A-2"]],
      ["$none", "No milestone", ["A-3", "A-4"]],
    ]);
  });

  test("a new issue in a milestone group is created on that milestone", () => {
    expect(draftForGroup("milestone", "20", board, issues, "all")).toEqual({ milestones: [v2] });
    expect(draftForGroup("milestone", "$none", board, issues, "all")).toEqual({ milestones: [] });
  });

  test("a stored milestone grouping survives a reload", () => {
    const prefs = parsePreferences({ display: { columns: "milestone", rows: "milestone" }, collapsed: { milestone: ["10"] } });
    expect([prefs.display.columns, prefs.display.rows]).toEqual(["milestone", "milestone"]);
    expect(prefs.collapsed).toEqual({ milestone: ["10"] });
  });
});

describe("milestone summaries", () => {
  test("count done issues per milestone over every issue, with the version's dates when Jira lists it", () => {
    const summaries = milestoneSummaries(["10", "20", "$none"], issues, board, options);
    expect(summaries.get("10")).toEqual({ done: 1, total: 2, version: { ...v1, releaseDate: "2026-12-05", released: false } });
    expect(summaries.get("20")).toEqual({ done: 1, total: 1, version: { ...v2, startDate: "2027-01-01" } });
    expect(summaries.get("$none")).toEqual({ done: 1, total: 2 });
  });

  test("a milestone Jira doesn't list counts its issues without a version", () => {
    const summaries = milestoneSummaries(["99"], [issue("A-9", { milestones: [{ id: "99", name: "Gone" }] })], board, options);
    expect(summaries.get("99")).toEqual({ done: 0, total: 1 });
    expect(versionById(options, "99")).toBeUndefined();
  });

  test("the picker offers unarchived versions with their dates, then versions only issues name", () => {
    const onArchived = issue("A-5", { milestones: [{ id: "30", name: "0.9" }, { id: "40", name: "Legacy" }] });
    expect(milestoneChoices(options, [...issues, onArchived], "A")).toEqual([
      { ...v1, releaseDate: "2026-12-05", released: false },
      { ...v2, startDate: "2027-01-01" },
      { id: "30", name: "0.9" },
      { id: "40", name: "Legacy" },
    ]);
  });
});
