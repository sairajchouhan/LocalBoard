import { afterEach, expect, test, setSystemTime } from "bun:test";
import { armReminder } from "./reminder-timer";

afterEach(() => setSystemTime());
/** An `armReminder` over a `later` the test fires by hand, at the times it names. */
function clock(at: string, now: string) {
  setSystemTime(new Date(now));
  const armed: { fn: () => void; ms: number }[] = [];
  let delivered = 0;
  const reminder = armReminder(
    at,
    () => delivered++,
    (fn, ms) => {
      armed.push({ fn, ms });
      return () => {};
    },
  );
  return {
    reminder,
    armed,
    delivered: () => delivered,
    at: (time: string) => setSystemTime(new Date(time)),
    fire: () => armed.at(-1)!.fn(),
  };
}

test("a reminder fires at its exact due moment, not at the minute clock", () => {
  const c = clock("2026-12-10T19:20:00.000Z", "2026-12-10T19:18:25.000Z");
  expect(c.armed.map((a) => a.ms)).toEqual([95_000]);
  // A clock tick re-runs the effect: the new timer still lands on the due moment, not on the tick.
  c.at("2026-12-10T19:19:16.000Z");
  c.reminder.check();
  expect(c.delivered()).toBe(0);
  c.at("2026-12-10T19:20:00.000Z");
  c.fire();
  expect(c.delivered()).toBe(1);
  // The tab waking up after the minute the due moment fell in delivers nothing more.
  c.at("2026-12-10T19:20:16.000Z");
  c.reminder.check();
  expect(c.delivered()).toBe(1);
});

test("a timer that fires a hair early waits out the rest instead of losing the reminder", () => {
  const c = clock("2026-12-10T19:20:00.000Z", "2026-12-10T19:19:59.000Z");
  // setTimeout may fire a millisecond short of the delay it was given: the reminder is not due yet.
  c.at("2026-12-10T19:19:59.999Z");
  c.fire();
  expect(c.delivered()).toBe(0);
  expect(c.armed.at(-1)!.ms).toBe(1);
  c.at("2026-12-10T19:20:00.000Z");
  c.fire();
  expect(c.delivered()).toBe(1);
});

test("a timer the browser throttled delivers as soon as the tab is looked at again", () => {
  const c = clock("2026-12-10T19:20:00.000Z", "2026-12-10T19:18:25.000Z");
  c.at("2026-12-10T19:21:16.000Z");
  c.reminder.check();
  expect(c.delivered()).toBe(1);
  expect(c.armed).toHaveLength(1);
});
