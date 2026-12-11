import { expect, test } from "bun:test";
import { addFilterLeft, anchoredPlacement, asBox, settledBox } from "./menu-geometry";

/** 900px window, a 300px-wide menu that opened at 400 among a long list. */
const WINDOW = 900;
const BESIDE = asBox({ left: 40, top: 398, maxHeight: WINDOW - 24 });
const UNDER = asBox({ left: 600, top: 330, maxHeight: 400 });

test("a menu keeps the edge and top it settled on as its list filters", () => {
  const opened = settledBox(null, BESIDE, true);
  expect(opened.box).toEqual(BESIDE);
  expect(opened.fresh).toBe(true);

  // Beside its row: the right edge it opened at holds while the list's height, and the menu's width, change.
  const taller = settledBox(opened.settled, { left: 20, top: 120, maxHeight: 300 }, true);
  expect(taller.box).toEqual(BESIDE);
  expect(taller.fresh).toBe(false);
  // Under its row: the left edge and the top hold the same way.
  const under = settledBox(null, UNDER, true);
  expect(settledBox(under.settled, { left: 560, top: 260, maxHeight: 300 }, true).box).toEqual(UNDER);
});

test("a layout without rows keeps the placement it would have had and does not settle the opening", () => {
  const early = settledBox(null, BESIDE, false);
  expect(early.box).toEqual(BESIDE);
  expect(early.settled).toBeNull();
});

test("a page that moved re-decides the box, and the new one is kept", () => {
  const opened = settledBox(null, BESIDE, true);
  const moved = settledBox(null, { left: 40, top: 260, maxHeight: WINDOW - 24 }, true);
  expect(moved.box.top).toBe(260);
  expect(settledBox(moved.settled, BESIDE, true).box.top).toBe(260);
  expect(opened.settled?.top).toBe(398);
});

test("a box names the edge its anchor pinned, never both", () => {
  expect(asBox({ left: 40, right: 99, top: 1, maxHeight: 2 })).toEqual({ left: 40, top: 1, maxHeight: 2 });
  expect(asBox({ right: 99, top: 1, maxHeight: 2 })).toEqual({ right: 99, top: 1, maxHeight: 2 });
  expect(asBox({ top: "12vh", maxHeight: "80vh" })).toEqual({ top: "12vh", maxHeight: "80vh" });
});

test("the Add filter panel keeps its right edge 11px inside the window", () => {
  // Live Linear: right edges 1429, 789, 1089 and 1589 at 1440, 800, 1100 and 1600.
  expect(addFilterLeft(1440)).toBe(1237);
  expect(addFilterLeft(800)).toBe(597);
  expect(addFilterLeft(1100)).toBe(897);
  expect(addFilterLeft(1600)).toBe(1397);
});

test("a held box still fits the window from the top it settled at", () => {
  // What MenuSurface does beside a row: the room under the settled top is the menu's max-height.
  const placement = anchoredPlacement({ trigger: { top: 300, bottom: 330, width: 100 }, height: 600, windowHeight: WINDOW, gap: 4.5 });
  const { box } = settledBox(null, asBox({ left: 40, top: placement.top, maxHeight: placement.maxHeight }), true);
  expect(Number(box.top) + Number(box.maxHeight)).toBeLessThanOrEqual(WINDOW);
});
