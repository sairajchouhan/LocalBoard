import { expect, test } from "bun:test";
import { canSearchMirror } from "./local-search";

test("local search requires a large fully hydrated clean revision and supported filters", () => {
  expect(canSearchMirror(5000, 1, 5000, false, false, [])).toBe(true);
  expect(canSearchMirror(4999, 1, 4999, false, false, [])).toBe(false);
  expect(canSearchMirror(5000, 0, 5000, false, false, [])).toBe(false);
  expect(canSearchMirror(5000, 1, 6000, false, false, [])).toBe(false);
  expect(canSearchMirror(5000, 1, 5000, true, false, [])).toBe(false);
  expect(canSearchMirror(5000, 1, 5000, false, true, [])).toBe(false);
  expect(canSearchMirror(5000, 1, 5000, false, false, [{ field: "status", values: ["Todo"] }])).toBe(false);
  expect(canSearchMirror(5000, 1, 5000, false, false, [{ field: "epic", values: ["TEST-1"] }])).toBe(false);
  expect(canSearchMirror(5000, 1, 5000, false, false, [{ field: "board", values: ["1"] }])).toBe(true);
});
