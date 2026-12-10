import { expect, test } from "bun:test";
import { anchoredPlacement, settledTop } from "./menu-geometry";

/** 900px window, a 300px menu that opened at 400 among a long list. */
const WINDOW = 900;

test("a menu keeps the top it settled at as its list shrinks or grows", () => {
  const opened = settledTop(null, 400, 400, WINDOW);
  expect(opened.top).toBe(400);
  expect(opened.room).toBe(WINDOW - 400 - 12);

  // The same anchor row, a menu re-decided from a shorter list first, then a taller one: the top holds either way.
  for (const top of [120, 640]) expect(settledTop(opened.settled, 400, top, WINDOW).top).toBe(400);
});

test("an anchor that moved re-places the menu", () => {
  const opened = settledTop(null, 400, 400, WINDOW);
  const scrolled = settledTop(opened.settled, 260, 260, WINDOW);
  expect(scrolled.top).toBe(260);
  expect(scrolled.room).toBe(WINDOW - 260 - 12);
});

test("a settled top leaves the menu a room to the window's edge, never less than a usable one", () => {
  expect(settledTop(null, 620, 620, WINDOW).room).toBe(WINDOW - 620 - 12);
  // A top within 100px of the bottom still shows a menu: the edge is not allowed to squeeze it shut.
  expect(settledTop(null, 860, 860, WINDOW).room).toBe(100);
});

test("a menu cut to its room fits the window from the top it settled at", () => {
  // What MenuSurface does: the settled top, and the smaller of Linear's room and the space below it.
  const placement = anchoredPlacement({ trigger: { top: 300, bottom: 330, width: 100 }, height: 600, windowHeight: WINDOW, gap: 4.5 });
  const { top, room } = settledTop(null, 300, placement.top, WINDOW);
  expect(top + Math.min(placement.maxHeight, room)).toBeLessThanOrEqual(WINDOW - 12);
});
