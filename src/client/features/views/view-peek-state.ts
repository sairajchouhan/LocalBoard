import { get } from "@/client/state/store";
import { loadFull } from "@/client/state/server-data";
import {
  closePeek,
  isPeekOpen,
  onPeekKey,
  PEEK_HOLD_MS,
  releasePeekHold,
  togglePeek as toggleFocusPeek,
  usePeekKey,
  type PeekState,
} from "@/client/lib/focus-store";

export type Peek = PeekState;
export { PEEK_HOLD_MS, closePeek, isPeekOpen, usePeekKey };

/** Where the peek sits when the view gives it no container (`q`: `rightOffset:24, topOffset:88, reservedHeight:88+toolbar`). */
export const PEEK_TOP = 88;
export const PEEK_RIGHT = 24;

// Linear's peek hydrates the issue it shows (`wv(t.hydrate())`) for its description.
onPeekKey((key) => {
  if (!get().fullErrors.get(key)) void loadFull(key);
});

/** Space down (not a repeat): opens the peek on `key`, or closes an open one. */
export function peekKeyDown(peek: Peek, key: string | undefined, now: number): Peek {
  if (peek) return null;
  return key ? { key, openedAt: now } : null;
}

/** Space up: a held press closes the peek it opened; a tap leaves it open. */
export function peekKeyUp(peek: Peek, now: number): Peek {
  return peek && now - peek.openedAt > PEEK_HOLD_MS ? null : peek;
}

/** The peek's fixed offsets and the height it may grow to: the window below its top, less any desktop toolbar. */
export function peekPlacement(toolbarHeight = 0) {
  return { top: PEEK_TOP + toolbarHeight, right: PEEK_RIGHT, maxHeight: `calc(100dvh - ${PEEK_TOP + toolbarHeight}px)` };
}

/** Space on `key` (the focused or hovered item): opens the peek on it, or closes the open one. */
export function togglePeek(key: string | undefined) {
  toggleFocusPeek(key, Date.now());
}

export { releasePeekHold };
