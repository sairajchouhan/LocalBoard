import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouterState } from "@tanstack/react-router";

/**
 * Linear's highlight of a linked comment (startup-root `NL`, used by the comment as `variant: "outline"`): the comment
 * holds an accent ring for 7 s (`nMt = 7 * SECOND`), then fades it out over 600 ms (`rMt`), or over 150 ms (`iMt`) once a
 * mouse press anywhere ends it early (`tMt`). The ring's own fade-in (0.3 s after 0.4 s) is CSS (`.anchor-highlight`).
 */
export const HIGHLIGHT_MS = 7000;
/** Linear's `IssueCommentsAndHistory` (`rr({ highlightDuration: 2e3 })`): activity rows hold the ring for 2 s. */
export const ACTIVITY_HIGHLIGHT_MS = 2000;
export const FADE_MS = 600;
export const FAST_FADE_MS = 150;
/** Linear's `aMt`: the second look after the first centring, for content that moved the target meanwhile. */
export const RECHECK_MS = 100;

export type HighlightPhase = "in" | "out" | "fast-out";

type Timers = {
  setTimeout: (run: () => void, ms: number) => unknown;
  clearTimeout: (id: never) => void;
};
const realTimers: Timers = {
  setTimeout: (run, ms) => setTimeout(run, ms),
  clearTimeout: (id) => clearTimeout(id),
};

/** NL's timeline without React: `start` rings, `press` fades fast, and `show` hears each phase, `undefined` once gone. */
export function highlightTimeline(
  show: (phase: HighlightPhase | undefined) => void,
  timers: Timers = realTimers,
  durationMs = HIGHLIGHT_MS,
) {
  let timer: unknown;
  let phase: HighlightPhase | undefined;
  const go = (next: HighlightPhase | undefined, after?: number) => {
    if (timer !== undefined) timers.clearTimeout(timer as never);
    timer = undefined;
    phase = next;
    show(next);
    if (next === "in") timer = timers.setTimeout(() => go("out", FADE_MS), durationMs);
    else if (next) timer = timers.setTimeout(() => go(undefined), after ?? FADE_MS);
  };
  return {
    start: () => go("in"),
    press: () => {
      if (phase === "in") go("fast-out", FAST_FADE_MS);
    },
    stop: () => {
      if (timer !== undefined) timers.clearTimeout(timer as never);
      timer = undefined;
    },
    get phase() {
      return phase;
    },
  };
}

type Align = "start" | "end" | "center" | "nearest";
/** Linear's `t6e`: how far a scroller moves so the span [top, bottom] sits at `align` within [viewTop, viewBottom]. */
export function alignDelta(top: number, bottom: number, viewTop: number, viewBottom: number, align: Align) {
  if (align === "start") return top - viewTop;
  if (align === "end") return bottom - viewBottom;
  if (align === "nearest") {
    const above = top < viewTop;
    if (above === bottom > viewBottom) return 0;
    return above === bottom - top > viewBottom - viewTop ? bottom - viewBottom : top - viewTop;
  }
  return (top + bottom) / 2 - (viewTop + viewBottom) / 2;
}

const px = (value: string) => Number.parseFloat(value) || 0;
const scrollsY = (overflow: string) => /auto|scroll|overlay/.test(overflow);
function scrollParent(el: Element): Element | null {
  const doc = el.ownerDocument;
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (p === doc.scrollingElement) return p;
    if (scrollsY(doc.defaultView!.getComputedStyle(p).overflowY)) return p;
  }
  return doc.scrollingElement;
}

/**
 * Linear's `oT(element, align)`: every scroller from the target outwards moves just enough to put it at `align`,
 * honouring each scroller's scroll-padding and the target's scroll-margin. A target taller than 70% of the window aligns
 * to its start instead, so its beginning shows. Vertical only: our panes never scroll comments sideways.
 */
export function scrollToAlign(el: Element, align: Align = "center") {
  const doc = el.ownerDocument,
    view = doc.defaultView;
  if (!view || !el.isConnected) return;
  const rect = el.getBoundingClientRect(),
    style = view.getComputedStyle(el);
  const top = rect.top - px(style.scrollMarginTop),
    bottom = rect.bottom + px(style.scrollMarginBottom);
  const to = bottom - top > view.innerHeight * 0.7 ? "start" : align;
  let moved = 0;
  for (let s = scrollParent(el); s; s = s === doc.scrollingElement ? null : scrollParent(s)) {
    const root = s === doc.scrollingElement,
      css = view.getComputedStyle(s);
    if (!root && !scrollsY(css.overflowY)) continue;
    const viewTop = root ? 0 : s.getBoundingClientRect().top + s.clientTop;
    const height = root ? view.innerHeight : s.clientHeight;
    const delta = alignDelta(
      top - moved,
      bottom - moved,
      viewTop + px(css.scrollPaddingTop),
      viewTop + height - px(css.scrollPaddingBottom),
      to,
    );
    if (delta !== 0) s.scrollBy({ top: delta, behavior: "instant" });
    moved += Math.max(-s.scrollTop, Math.min(delta, s.scrollHeight - s.clientHeight - s.scrollTop));
  }
}

/** Linear's `$jt`: the whole target is inside the window. */
function inWindow(el: Element) {
  const r = el.getBoundingClientRect(),
    view = el.ownerDocument.defaultView!;
  return r.top >= 0 && r.left >= 0 && r.bottom <= view.innerHeight && r.right <= view.innerWidth;
}

/** Linear's `aMt`, the comment highlight's `onHighlight`: centre at once, and again 100 ms later if it isn't all in view. */
export function revealCentred(el: Element, timers: Pick<Timers, "setTimeout"> = realTimers, frame = requestAnimationFrame) {
  frame(() => scrollToAlign(el));
  timers.setTimeout(() => {
    if (!inWindow(el)) frame(() => scrollToAlign(el));
  }, RECHECK_MS);
}

/** Anchors already highlighted, per history entry: Linear's `highlightedIds`, which its activity clears on a new location
 *  key. A remount (switching rows and back) doesn't ring again; a new visit to the link does. */
const shown = new Set<string>();

/** Whether `anchor` rings now: the address points at it, and this history entry hasn't rung it yet (it then counts as rung). */
export function ringsNow(anchor: string, hash: string, entry: string, rung: Set<string> = shown) {
  if (!anchor || hash !== anchor) return false;
  const mark = `${anchor}@${entry}`;
  if (rung.has(mark)) return false;
  rung.add(mark);
  return true;
}

/** The router's hash (without "#") and history entry. A hash set in place (`showAnchor`) keeps the entry. */
export function useLocationAnchor() {
  const hash = useRouterState({ select: (s) => s.location.hash });
  const entry = useRouterState({
    select: (s) => s.location.state.__TSR_key ?? s.location.href,
  });
  return { hash, entry };
}

/**
 * Rings `anchor` (an element id, "comment-<id>") while the address points at it, and centres it once on arrival: Linear's
 * `NL` with `shouldHighlight: isCommentIdInHash` and `onHighlight: aMt`. It follows the router's location rather than
 * `hashchange`, which fired before a newly opened issue's comments listened (R4-inbox-D2).
 */
export function useAnchorHighlight(anchor: string, durationMs = HIGHLIGHT_MS) {
  const { hash, entry } = useLocationAnchor();
  const [phase, setPhase] = useState<HighlightPhase>();
  const [timeline] = useState(() => highlightTimeline(setPhase, realTimers, durationMs));
  const target = !!anchor && hash === anchor;
  useLayoutEffect(() => {
    if (!target || !ringsNow(anchor, hash, entry)) return;
    timeline.start();
    const el = document.getElementById(anchor);
    if (el) revealCentred(el);
  }, [target, anchor, hash, entry, timeline]);
  useEffect(() => () => timeline.stop(), [timeline]);
  usePressToFade(phase, timeline);
  return phase;
}

/** Linear's press anywhere ends a highlight early. */
function usePressToFade(phase: HighlightPhase | undefined, timeline: ReturnType<typeof highlightTimeline>) {
  useEffect(() => {
    if (phase !== "in") return;
    const press = () => timeline.press();
    document.addEventListener("mousedown", press);
    return () => document.removeEventListener("mousedown", press);
  }, [phase, timeline]);
}

/**
 * Rings every entry a notification covers as one box, the way Linear rings the one history entry its notification is about:
 * each row it covers holds the ring for 2 s, then fades. One timeline for the whole run, started once per reveal.
 */
export function useRevealRing(seq: number, covered: boolean, durationMs = ACTIVITY_HIGHLIGHT_MS) {
  const [phase, setPhase] = useState<HighlightPhase>();
  const [timeline] = useState(() => highlightTimeline(setPhase, realTimers, durationMs));
  const rung = useRef(0);
  useLayoutEffect(() => {
    if (!covered || !seq || rung.current === seq) return;
    rung.current = seq;
    timeline.start();
  }, [covered, seq, timeline]);
  useEffect(() => () => timeline.stop(), [timeline]);
  usePressToFade(phase, timeline);
  return phase;
}

/** A notification reveal target handed from Inbox / desktop push to the opened issue's Activity feed. */
export type ActivityRevealNote = {
  kind: string;
  actorName?: string;
  time: string;
  commentId?: string;
};

export type NotificationReveal = {
  issueKey: string;
  seq: number;
  head: ActivityRevealNote;
  unreadNotes: readonly ActivityRevealNote[];
};

let revealSeq = 0;
let activeReveal: NotificationReveal | null = null;
const revealListeners = new Set<() => void>();

export function setNotificationReveal(
  issueKey: string,
  head: ActivityRevealNote,
  unreadNotes: readonly ActivityRevealNote[] = [],
) {
  activeReveal = { issueKey, seq: ++revealSeq, head, unreadNotes };
  for (const fn of revealListeners) fn();
}

export function clearNotificationReveal(issueKey?: string) {
  if (!activeReveal) return;
  if (issueKey && activeReveal.issueKey !== issueKey) return;
  activeReveal = null;
  for (const fn of revealListeners) fn();
}

export function useNotificationReveal(issueKey: string): NotificationReveal | null {
  const [snap, setSnap] = useState<NotificationReveal | null>(() =>
    activeReveal?.issueKey === issueKey ? activeReveal : null,
  );
  useEffect(() => {
    const sync = () => setSnap(activeReveal?.issueKey === issueKey ? activeReveal : null);
    sync();
    revealListeners.add(sync);
    return () => {
      revealListeners.delete(sync);
    };
  }, [issueKey]);
  return snap;
}

/** Max drift between Jira's changelog write and its bell notification timestamp (matches `NOTIFIED_MS`). */
const REVEAL_WINDOW_MS = 5 * 60_000;

export type MatchableActivity = {
  id: string;
  at: string;
  actorName?: string;
  fields: readonly string[];
};

function expectedFields(kind: string): readonly string[] {
  if (kind === "status") return ["status"];
  if (kind === "assigned" || kind === "unassigned") return ["assignee"];
  return [];
}

/** The best-scoring event for a note, skipping `taken` ones: exact field + actor first, then an actor match, then a field
 *  match, then the closest timestamp. */
function bestEvent(
  events: readonly MatchableActivity[],
  note: ActivityRevealNote,
  taken: ReadonlySet<string>,
): { id: string; score: number } | null {
  const targetMs = Date.parse(note.time);
  const actor = note.actorName?.trim().toLowerCase() ?? "";
  const wantFields = expectedFields(note.kind);

  let best: { id: string; score: number } | null = null;
  for (const ev of events) {
    if (taken.has(ev.id)) continue;
    const evMs = Date.parse(ev.at);
    const diff = Number.isFinite(targetMs) && Number.isFinite(evMs) ? Math.abs(targetMs - evMs) : Infinity;
    if (diff > REVEAL_WINDOW_MS) continue;
    const sameActor = !!actor && (ev.actorName?.trim().toLowerCase() ?? "") === actor;
    const sameField = wantFields.length > 0 && ev.fields.some((f) => wantFields.includes(f));
    // Lower score wins.
    const tier = sameField && sameActor ? 0 : sameActor ? 1 : sameField ? 2 : 3;
    const score = tier * REVEAL_WINDOW_MS * 10 + diff;
    if (!best || score < best.score) best = { id: ev.id, score };
  }
  return best;
}

/** Matches a non-comment notification to its corresponding Activity entry anchor (`activity-<id>` or `issue-created`).
 *  `taken` holds entries another note of the same notification already claimed. */
export function matchActivityAnchor(
  events: readonly MatchableActivity[],
  note: ActivityRevealNote,
  hasCreation: boolean,
  taken: ReadonlySet<string> = new Set(),
): string | null {
  if (note.commentId) return `comment-${note.commentId}`;
  if (note.kind === "created" && hasCreation) return "issue-created";
  if (!events.length) return hasCreation ? "issue-created" : null;

  const best = bestEvent(events, note, taken);
  if (best) return `activity-${best.id}`;

  // Fallback when Jira's notification timestamp drifted past 5 min: the latest matching-actor event, else the latest event.
  const actor = note.actorName?.trim().toLowerCase() ?? "";
  const latest = (match: (ev: MatchableActivity) => boolean) => {
    for (let i = events.length - 1; i >= 0; i--) {
      const ev = events[i]!;
      if (!taken.has(ev.id) && match(ev)) return `activity-${ev.id}`;
    }
    return null;
  };
  if (actor) {
    const byActor = latest((ev) => (ev.actorName?.trim().toLowerCase() ?? "") === actor);
    if (byActor) return byActor;
  }
  return latest(() => true) ?? (hasCreation ? "issue-created" : null);
}

/**
 * Matches all non-comment unread notes in a stacked notification to their Activity entry IDs, one entry each. Jira notifies
 * once per change, so two notes of one edit share a timestamp and actor; a note that names its field claims its entry
 * before a note that only knows the actor and time, so neither can take the other's entry and leave it unhighlighted.
 * A record that split into several rows (its small fields go two to a row) covers them all.
 */
export function matchUnreadActivityIds(
  events: readonly MatchableActivity[],
  unreadNotes: readonly ActivityRevealNote[],
): ReadonlySet<string> {
  const taken = new Set<string>();
  const ids = new Set<string>();
  const notes = unreadNotes.filter((note) => !note.commentId);
  const confidence = (note: ActivityRevealNote) => bestEvent(events, note, new Set())?.score ?? Infinity;
  for (const note of [...notes].sort((a, b) => confidence(a) - confidence(b))) {
    const anchor = matchActivityAnchor(events, note, false, taken);
    if (!anchor?.startsWith("activity-")) continue;
    const row = events.find((ev) => ev.id === anchor.slice("activity-".length));
    if (!row) continue;
    // Every row of the record the note is about: one actor's rows written at one moment are one record.
    for (const ev of events) {
      if (ev.at === row.at && ev.actorName === row.actorName) {
        taken.add(ev.id);
        ids.add(ev.id);
      }
    }
  }
  return ids;
}
