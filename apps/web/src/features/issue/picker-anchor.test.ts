import { describe, expect, test } from "bun:test";
import { anchorsField } from "./picker-anchor";

describe("a property picker's anchor", () => {
  test("Escape from Priority, then Labels, opens beside the Labels row", () => {
    // The reported bug: focus rests on priority's button after its picker closed, and the Labels picker took it as its anchor,
    // so Escape from Labels landed back on Priority.
    expect(anchorsField("labels", { labelChip: false, row: "priority" })).toBe(false);
  });

  test("a label chip is the anchor of the label menu", () => {
    expect(anchorsField("labels", { labelChip: true, row: null })).toBe(true);
  });

  test("a picker's own property row is the anchor", () => {
    expect(anchorsField("labels", { labelChip: false, row: "labels" })).toBe(true);
    expect(anchorsField("priority", { labelChip: false, row: "priority" })).toBe(true);
    expect(anchorsField("status", { labelChip: false, row: "assignee" })).toBe(false);
  });

  test("a label chip is not the anchor of another field's menu", () => {
    expect(anchorsField("priority", { labelChip: true, row: null })).toBe(false);
  });

  test("no focused property control keeps the field's own row", () => {
    expect(anchorsField("labels", null)).toBe(false);
  });
});
