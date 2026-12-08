import { expect, test } from "bun:test";
import { priorityRank } from "./priority";

test("orders Jira's default and legacy priority names from urgent to unknown", () => {
  const names = [
    "Custom", "Minor", "Major", "Trivial", "Normal", "Highest", "showstopper",
    "Low", "High", "Blocker", "Medium", "Critical", "No priority",
  ];
  expect(names.sort((a, b) => priorityRank(a) - priorityRank(b))).toEqual([
    "Highest", "showstopper", "Blocker", "Critical", "Major", "High", "Normal", "Medium",
    "Minor", "Low", "Custom", "Trivial", "No priority",
  ]);
  expect(priorityRank(undefined)).toBe(priorityRank("No priority"));
});
