/** Low-overhead `performance.mark` / `performance.measure` instrumentation for the four core keyboard actions:
 *  - `status-move`: moving a card with `1`–`7` (or status shortcut)
 *  - `open-issue`: opening an issue (`Enter` / detail panel)
 *  - `switch-view`: switching views (Active / All / Backlog / saved view)
 *  - `open-palette`: opening the `⌘K` command palette
 *
 *  Each span starts from the triggering keyboard event's `timeStamp` (when available, else `performance.now()`) and ends
 *  once React commits the resulting DOM update (`useLayoutEffect`). */

export type KeyboardAction = "status-move" | "open-issue" | "switch-view" | "open-palette";

const pending = new Map<KeyboardAction, number>();
let lastKeydownStamp: number | undefined;

/** Records the current keydown event's `timeStamp` so any keyboard action triggered during dispatch starts from the event itself. */
export function recordKeydownStamp(timeStamp: number) {
  lastKeydownStamp = timeStamp;
}

/** Starts timing `action`. Uses the active keydown event's `timeStamp` when `startTime` is omitted and recent. */
export function startKeyboardAction(action: KeyboardAction, startTime?: number) {
  const perf = globalThis.performance;
  if (!perf) return;
  const now = perf.now();
  const start =
    startTime ?? (lastKeydownStamp !== undefined && now - lastKeydownStamp < 1000 ? lastKeydownStamp : now);
  pending.set(action, start);
  perf.clearMarks(`kb:${action}:start`);
  perf.mark(`kb:${action}:start`, { startTime: start });
}

/** Completes timing `action` after its React commit, recording a `kb:<action>` performance measure. */
export function finishKeyboardAction(action: KeyboardAction): number | undefined {
  const start = pending.get(action);
  if (start === undefined) return undefined;
  pending.delete(action);
  const perf = globalThis.performance;
  if (!perf) return undefined;
  const end = perf.now();
  perf.clearMarks(`kb:${action}:end`);
  perf.mark(`kb:${action}:end`, { startTime: end });
  perf.clearMeasures(`kb:${action}`);
  perf.measure(`kb:${action}`, { start, end });
  return end - start;
}

/** True while `action` has an in-flight keyboard measurement waiting for commit. */
export function hasPendingKeyboardAction(action: KeyboardAction) {
  return pending.has(action);
}
