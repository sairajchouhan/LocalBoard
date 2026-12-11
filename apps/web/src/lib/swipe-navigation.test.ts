import { describe, expect, test } from "bun:test";
import {
  SWIPE_IDLE_MS,
  installSwipeNavigation,
  scrollsHorizontally,
  startSwipe,
  swipeStep,
  type ScrollMetrics,
} from "./swipe-navigation";

/** Runs wheel events through one swipe and lists what it navigated. */
function swipe(events: Array<{ dx: number; dy?: number; at: number }>) {
  let state = startSwipe();
  const navigations: string[] = [];
  for (const { dx, dy = 0, at } of events) {
    const step = swipeStep(state, { deltaX: dx, deltaY: dy, at });
    state = step.state;
    if (step.navigate) navigations.push(step.navigate);
  }
  return navigations;
}

const scroller = (over: Partial<ScrollMetrics> = {}): ScrollMetrics => ({
  overflowX: "auto",
  scrollLeft: 0,
  scrollWidth: 800,
  clientWidth: 400,
  ...over,
});

describe("swipeStep", () => {
  test("a rightward swipe goes back once", () => {
    expect(swipe([{ dx: -50, at: 0 }, { dx: -50, at: 16 }, { dx: -50, at: 32 }])).toEqual(["back"]);
  });

  test("a leftward swipe goes forward once", () => {
    expect(swipe([{ dx: 50, at: 0 }, { dx: 50, at: 16 }, { dx: 50, at: 32 }])).toEqual(["forward"]);
  });

  test("a swipe under the threshold does not navigate", () => {
    expect(swipe([{ dx: -40, at: 0 }, { dx: -40, at: 16 }])).toEqual([]);
  });

  test("the swipe's own momentum does not navigate a second time", () => {
    const events = [{ dx: -50, at: 0 }, { dx: -50, at: 16 }, { dx: -50, at: 32 }];
    for (let i = 1; i <= 8; i++) events.push({ dx: -40, at: 32 + i * 16 });
    expect(swipe(events)).toEqual(["back"]);
  });

  test("a gesture after the momentum ends navigates again", () => {
    const rest = 32 + SWIPE_IDLE_MS + 1;
    expect(swipe([{ dx: -130, at: 0 }, { dx: -40, at: 16 }, { dx: -130, at: rest }])).toEqual([
      "back",
      "back",
    ]);
  });

  test("scrolling vertically cancels the swipe it interrupts", () => {
    expect(
      swipe([
        { dx: -80, at: 0 },
        { dx: -10, dy: -90, at: 16 },
        { dx: -80, at: 32 },
      ]),
    ).toEqual([]);
  });

  test("a change of direction starts a new swipe", () => {
    expect(swipe([{ dx: -100, at: 0 }, { dx: 90, at: 16 }, { dx: 40, at: 32 }])).toEqual([]);
  });
});

describe("scrollsHorizontally", () => {
  test("a scroller that can move the swipe's way keeps it", () => {
    expect(scrollsHorizontally([scroller({ scrollLeft: 40 })], -30)).toBe(true);
    expect(scrollsHorizontally([scroller({ scrollLeft: 40 })], 30)).toBe(true);
  });

  test("a scroller at the edge of the swipe's way does not", () => {
    expect(scrollsHorizontally([scroller({ scrollLeft: 0 })], -30)).toBe(false);
    expect(scrollsHorizontally([scroller({ scrollLeft: 400 })], 30)).toBe(false);
  });

  test("an ancestor scroller counts, and one with nothing to scroll skips", () => {
    const chain = [scroller({ scrollLeft: 100, scrollWidth: 500 }), scroller({ scrollLeft: 0 }), scroller({ scrollLeft: 100 })];
    expect(scrollsHorizontally(chain, -30)).toBe(true);
    expect(
      scrollsHorizontally(
        [scroller({ scrollWidth: 400 }), scroller({ overflowX: "hidden", scrollLeft: 100 })],
        -30,
      ),
    ).toBe(false);
  });
});

describe("installSwipeNavigation", () => {
  test("a horizontal swipe nothing scrolls navigates, and a board's column scroll does not", () => {
    const listeners: Array<(event: WheelEvent) => void> = [];
    const view = {
      addEventListener: (_: string, listener: (event: WheelEvent) => void) => listeners.push(listener),
      getComputedStyle: () => ({ overflowX: "auto" }),
    } as unknown as Window;
    const calls: string[] = [];
    installSwipeNavigation(() => calls.push("back"), () => calls.push("forward"), view);
    const wheel = (deltaX: number, target: unknown, at = 0) => {
      const event = { deltaX, deltaY: 0, deltaMode: 0, timeStamp: at, target } as unknown as WheelEvent;
      for (const listener of listeners) listener(event);
    };
    const target = { scrollLeft: 0, scrollWidth: 400, clientWidth: 400, parentElement: null } as unknown as EventTarget;

    wheel(-130, target);
    expect(calls).toEqual(["back"]);
    wheel(130, target);
    expect(calls).toEqual(["back"]);
    wheel(130, target, SWIPE_IDLE_MS + 1);
    expect(calls).toEqual(["back", "forward"]);
  });
});
