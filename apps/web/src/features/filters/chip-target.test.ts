import { describe, expect, test } from "bun:test";
import type { FilterGroup } from "@localboard/shared/view-model";
import { chipTarget } from "./chip-target";

const group = (ids: string[]): FilterGroup => ({
  id: "root",
  join: "and",
  children: ids.map((id) => ({ id, field: "priority", op: "is", values: ["High"] })),
});
const view = (board: number, ids: string[]) => ({ board, filters: group(ids) });

describe("the filters a chip edits", () => {
  test("a saved view's own rule is edited on the view", () => {
    // The reported bug: the chip's value menu mounted without a target, wrote a temporary page rule, and the view kept High.
    expect(chipTarget("saved-1", view(2, ["saved-1"]), 2)).toBe("view");
  });

  test("a page rule stays on the page while a view is open", () => {
    expect(chipTarget("temp-1", view(2, ["saved-1"]), 2)).toBe("page");
  });

  test("another board's view is not the rule's home", () => {
    expect(chipTarget("saved-1", view(3, ["saved-1"]), 2)).toBe("page");
  });

  test("no rule and no view are the page's", () => {
    expect(chipTarget(undefined, view(2, ["saved-1"]), 2)).toBe("page");
    expect(chipTarget("saved-1", null, 2)).toBe("page");
  });
});
