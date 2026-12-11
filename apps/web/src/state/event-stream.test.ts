import { expect, test } from "bun:test";
import { sharedWant } from "./event-stream";

test("a browser's tabs ask for one stream, active while any tab is visible, naming every open issue", () => {
  // No tab: no stream.
  expect(sharedWant([])).toBeUndefined();
  // Every tab hidden: the stream still asks for inbox events, without active board polling.
  expect(sharedWant(["?hidden=1", "?hidden=1"])).toBe("?hidden=1");
  // One visible tab is enough to keep the browser's stream active.
  expect(sharedWant(["?hidden=1", ""])).toBe("");
  // A visible tab's open issue, and the same issue in two tabs, reach the server once each.
  expect(sharedWant(["", "?issue=KAN-1"])).toBe("?issues=KAN-1");
  expect(sharedWant(["?issue=KAN-1"])).toBe("?issues=KAN-1");
  expect(sharedWant(["?issue=KAN-1", "?issue=KAN-1", "?issue=KAN-2"])).toBe("?issues=KAN-1,KAN-2");
});
