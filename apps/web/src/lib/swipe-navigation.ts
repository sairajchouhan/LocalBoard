/**
 * macOS's two-finger swipe ("Swipe between pages") for the desktop shell. A browser performs this gesture itself, once a
 * horizontal scroll reaches the edge of the root scroller, and Electron never implements it (electron#2683 is still open),
 * so in the desktop app the gesture arrives as plain wheel deltas and does nothing. This adds the browser's rule to the
 * page: wheel deltas accumulate across one gesture, and a swipe past `SWIPE_THRESHOLD` goes back (a rightward swipe, negative
 * `deltaX`) or forward; a container that can still scroll that way keeps the gesture, the board's columns first of all.
 * Chrome needs none of it, so `installSwipeNavigation` is called from the desktop shell only, or the browser's own
 * navigation would run twice.
 */
export const SWIPE_THRESHOLD = 120;
/** A gap this long ends a gesture (and its momentum), so the next swipe can navigate again. */
export const SWIPE_IDLE_MS = 400;

export type SwipeState = { distance: number; armed: boolean; lastAt: number };
export type SwipeInput = { deltaX: number; deltaY: number; at: number };
export type SwipeStep = { state: SwipeState; navigate: "back" | "forward" | null };

export const startSwipe = (): SwipeState => ({ distance: 0, armed: true, lastAt: 0 });

/**
 * One wheel event, as the swipe sees it. `deltaX` is 0 when a scroll container took the gesture (or it is vertical), which
 * cancels the run. A step navigates at most once per gesture: the rest of the swipe's momentum arrives still inside the
 * idle window and is ignored until it ends.
 */
export function swipeStep(state: SwipeState, { deltaX, deltaY, at }: SwipeInput): SwipeStep {
  const idle = at - state.lastAt > SWIPE_IDLE_MS,
    armed = idle || state.armed,
    distance = idle ? 0 : state.distance;
  if (!deltaX || Math.abs(deltaX) <= Math.abs(deltaY))
    return { state: { distance: 0, armed, lastAt: at }, navigate: null };
  const next = distance + deltaX;
  // A change of direction is a new intent, not a longer swipe.
  if (distance && Math.sign(next) !== Math.sign(distance))
    return { state: { distance: 0, armed, lastAt: at }, navigate: null };
  if (!armed) return { state: { distance: next, armed, lastAt: at }, navigate: null };
  if (Math.abs(next) >= SWIPE_THRESHOLD)
    return { state: { distance: 0, armed: false, lastAt: at }, navigate: next < 0 ? "back" : "forward" };
  return { state: { distance: next, armed, lastAt: at }, navigate: null };
}

export type ScrollMetrics = { overflowX: string; scrollLeft: number; scrollWidth: number; clientWidth: number };

/** Whether any of `chain` (an event's target and its ancestors) can scroll horizontally in `deltaX`'s direction. Only a
 *  scroller the user can actually move counts: `overflow: hidden` clips programmatic scrolls, so it keeps none. */
export function scrollsHorizontally(chain: Iterable<ScrollMetrics>, deltaX: number): boolean {
  for (const { overflowX, scrollLeft, scrollWidth, clientWidth } of chain) {
    if (overflowX !== "auto" && overflowX !== "scroll" && overflowX !== "overlay") continue;
    const end = scrollWidth - clientWidth;
    if (end <= 0) continue;
    if (deltaX < 0 ? scrollLeft > 0 : scrollLeft < end - 1) return true;
  }
  return false;
}

/** An event target and its ancestors, measured for `scrollsHorizontally`. */
export function scrollChain(target: EventTarget | null, view: Window = window): ScrollMetrics[] {
  const chain: ScrollMetrics[] = [];
  const start = typeof Element !== "undefined" && target instanceof Element ? target : null;
  for (let node = start; node; node = node.parentElement) {
    const style = view.getComputedStyle(node);
    chain.push({
      overflowX: style.overflowX,
      scrollLeft: node.scrollLeft,
      scrollWidth: node.scrollWidth,
      clientWidth: node.clientWidth,
    });
  }
  return chain;
}

/** Adds the swipe to the window's wheel events: a horizontal swipe nothing scrolls goes `goBack` / `goForward`. */
export function installSwipeNavigation(goBack: () => void, goForward: () => void, view: Window = window) {
  let state = startSwipe();
  view.addEventListener(
    "wheel",
    (event) => {
      // A pinch (ctrl), a modified wheel and a line-based mouse wheel are not the two-finger gesture.
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.deltaMode !== 0) return;
      const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY),
        taken = horizontal && scrollsHorizontally(scrollChain(event.target, view), event.deltaX);
      const step = swipeStep(state, { deltaX: taken ? 0 : event.deltaX, deltaY: event.deltaY, at: event.timeStamp });
      state = step.state;
      if (step.navigate === "back") goBack();
      else if (step.navigate === "forward") goForward();
    },
    { passive: true },
  );
}
