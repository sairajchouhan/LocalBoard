import { expect, test } from "bun:test";
import { hasSavedViewChanges, parseViewWorkingCopies, type SavedView } from "./saved-view-model";
import { defaultPreferences } from "./view-model";

const baseline = (): SavedView => ({
  ...defaultPreferences(), id: "view", board: 1, kind: "custom", name: "Work",
  description: "", color: "gray", icon: "filter", createdAt: "", updatedAt: "",
});

test("saved view changes compare settings, ignoring ids, set order and collapsed groups", () => {
  const saved = baseline();
  saved.filters.children = [{ id: "rule", field: "priority", op: "is", values: ["high", "low"] }];
  saved.hidden = { status: ["todo", "done"] };
  const current = structuredClone(saved);
  current.filters.id = "new-root";
  current.filters.children = [{ id: "other-rule", field: "priority", op: "is", values: ["low", "high"] }];
  current.display.properties.reverse();
  current.hidden = { status: ["done", "todo"], assignee: [] };
  current.collapsed = { status: ["todo"] };
  expect(hasSavedViewChanges(saved, current)).toBe(false);
  current.filters.children = [{ id: "other-rule", field: "priority", op: "is", values: ["high"] }];
  expect(hasSavedViewChanges(saved, current)).toBe(true);
});

test("every display option and grouping preference marks a view changed, and restoring it clears the change", () => {
  const saved = baseline();
  const changed = [
    { display: { ...saved.display, layout: "list" as const } },
    { display: { ...saved.display, columns: "priority" as const } },
    { display: { ...saved.display, rows: "assignee" as const } },
    { display: { ...saved.display, ordering: "title" as const } },
    { display: { ...saved.display, descending: true } },
    { display: { ...saved.display, properties: [] } },
    { hidden: { status: ["done"] } },
    { order: { status: ["done", "todo"] } },
  ];
  for (const patch of changed) {
    expect(hasSavedViewChanges(saved, { ...saved, ...patch })).toBe(true);
    expect(hasSavedViewChanges(saved, saved)).toBe(false);
  }
  expect(hasSavedViewChanges({ ...saved, order: { status: ["todo", "done"] } },
    { ...saved, order: { status: ["done", "todo"] } })).toBe(true);
});

test("working preferences reload through validation and discard unsupported keys", () => {
  const display = defaultPreferences().display;
  expect(parseViewWorkingCopies({ view: { display, hidden: { status: ["done"] }, name: "Ignored" }, bad: null }))
    .toEqual({ view: { display, hidden: { status: ["done"] } } });
  expect(parseViewWorkingCopies(null)).toEqual({});
  expect(parseViewWorkingCopies({ view: { display: { layout: "obsolete" } } })).toEqual({ view: { display } });
});
