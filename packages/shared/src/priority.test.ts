import { expect, test } from "bun:test";
import { priorityLabel, priorityRank } from "./priority";

test("names Jira's top priority Urgent everywhere, as Linear does", () => {
  expect(priorityLabel("Highest")).toBe("Urgent");
  expect(priorityLabel("High")).toBe("High");
  expect(priorityLabel("Blocker")).toBe("Blocker");
  expect(priorityLabel("No priority")).toBe("No priority");
});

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
