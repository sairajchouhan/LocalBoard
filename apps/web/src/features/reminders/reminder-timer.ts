/** A reminder's timer: it fires at the due moment itself, not at the next tick of the minute clock. */
const MAX_WAIT = 2 ** 31 - 1;
const defaultLater = (fn: () => void, ms: number) => {
  const id = setTimeout(fn, ms);
  return () => clearTimeout(id);
};

/** Arms `deliver` for `at`'s exact time and returns its cancel and a `check` that runs the same decision now (the tab
 *  becoming visible again after the browser throttled its timers). A timer that fires a hair early waits out the rest
 *  instead of delivering nothing and leaving the reminder for the next clock tick. A wait longer than `setTimeout` keeps
 *  (24.8 days, under "A month from now") is waited out in steps. */
export function armReminder(
  at: string,
  deliver: () => void,
  later = defaultLater,
): { cancel: () => void; check: () => void } {
  const due = Date.parse(at);
  let cancel = () => {},
    delivered = false;
  const arm = () => {
    if (delivered) return;
    const left = due - Date.now();
    if (left > 0) cancel = later(arm, Math.min(left, MAX_WAIT));
    else {
      delivered = true;
      deliver();
    }
  };
  arm();
  return { cancel: () => cancel(), check: arm };
}
