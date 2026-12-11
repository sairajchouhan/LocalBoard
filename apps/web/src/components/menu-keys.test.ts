import { expect, test } from "bun:test";
import { menuKey, touchedAfter, type KeyAction, type KeyFacts } from "./menu-keys";

// The rows of Linear's labels picker, as the menu opens with no labels.
const ROWS = ["Improvement", "Feature", "Bug"];

const facts = (over: Partial<KeyFacts>): KeyFacts => ({
  key: "",
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  held: false,
  mac: true,
  search: { value: "", start: 0, end: 0 },
  row: null,
  numbered: false,
  inSubmenu: false,
  childOpen: false,
  onPage: false,
  afterArrow: false,
  hasSurface: true,
  page: 10,
  touched: false,
  ...over,
});

/** One labels picker session, carrying out menuKey's actions the way menu.tsx does, for what the user ends up with: the labels
 *  the issue has once the menu closes, and whether it closed. */
function newPicker(rows = ROWS) {
  let highlighted = -1;
  let touched = false;
  let open = true;
  const selected = new Set<string>();
  const keys = (key: string, shiftKey = false) =>
    facts({ key, shiftKey, row: highlighted < 0 ? null : { checkbox: true, submenu: false }, touched });
  const write = (row: string) => (selected.has(row) ? selected.delete(row) : selected.add(row));
  return {
    press(key: string, shiftKey = false) {
      const keyDown = keys(key, shiftKey);
      const action: KeyAction = menuKey(keyDown);
      touched = touchedAfter(keyDown, action, touched);
      if (action.type === "move") highlighted = Math.min(rows.length - 1, Math.max(0, highlighted + action.step));
      else if (action.type === "toggle") write(rows[highlighted]!);
      else if (action.type === "pickClose") {
        write(rows[highlighted]!);
        open = false;
      } else if (action.type === "done") open = false;
    },
    /** A press on the row's own checkbox: it toggles, the menu stays open. */
    check(row: string) {
      write(row);
      touched = true;
    },
    labels: () => [...selected],
    open: () => open,
  };
}

test("Enter on an untouched labels picker adds the highlighted label and closes it", () => {
  const picker = newPicker();
  picker.press("ArrowDown");
  picker.press("Enter");
  expect(picker.labels()).toEqual(["Improvement"]);
  expect(picker.open()).toBe(false);
});

test("Enter after Space closes the picker and leaves the labels as Space left them", () => {
  const picker = newPicker();
  picker.press("ArrowDown");
  picker.press(" ");
  expect(picker.open()).toBe(true);
  picker.press("Enter");
  expect(picker.labels()).toEqual(["Improvement"]);
  expect(picker.open()).toBe(false);
});

test("Enter after a checkbox was pressed closes the picker and leaves the labels as they are", () => {
  const picker = newPicker();
  picker.press("ArrowDown");
  picker.check("Improvement");
  picker.press("Enter");
  expect(picker.labels()).toEqual(["Improvement"]);
  expect(picker.open()).toBe(false);
});

test("after a toggle, an arrow key makes Enter pick again", () => {
  const picker = newPicker();
  picker.press("ArrowDown");
  picker.press(" ");
  picker.press("ArrowDown");
  picker.press("Enter");
  expect(picker.labels()).toEqual(["Improvement", "Feature"]);
  expect(picker.open()).toBe(false);
});

test("Shift+Enter toggles and keeps the picker open; the Enter after it only closes", () => {
  const picker = newPicker();
  picker.press("ArrowDown");
  picker.press("Enter", true);
  expect(picker.open()).toBe(true);
  expect(picker.labels()).toEqual(["Improvement"]);
  picker.press("Enter");
  expect(picker.labels()).toEqual(["Improvement"]);
  expect(picker.open()).toBe(false);
});

test("a single-select row picks on Enter while the session is untouched", () => {
  expect(menuKey(facts({ key: "Enter", row: { checkbox: false, submenu: false } }))).toEqual({ type: "pick" });
});

test("after a toggle, Enter on any row only closes the menu", () => {
  expect(menuKey(facts({ key: "Enter", row: { checkbox: false, submenu: false }, touched: true }))).toEqual({ type: "done" });
  // A submenu row still opens its submenu, as Linear's Enter does before it reads the session.
  expect(menuKey(facts({ key: "Enter", row: { checkbox: false, submenu: true }, touched: true }))).toEqual({ type: "pick" });
});
