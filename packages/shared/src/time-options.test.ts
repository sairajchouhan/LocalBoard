import { expect, test } from "bun:test";
import { snoozedFor, unsnoozedAgo } from "./time-options";

const now = Date.parse("2026-12-10T18:00:00Z");

test("a snooze line reads Linear's short distance, and its seconds branch", () => {
  expect(snoozedFor(now + 20_000, now)).toBe("Snoozed for a few more seconds");
  expect(snoozedFor(now + 60_000, now)).toBe("Snoozed for 1min");
  expect(snoozedFor(now + 5 * 60_000, now)).toBe("Snoozed for 5min");
  expect(snoozedFor(now + 3 * 3_600_000, now)).toBe("Snoozed for 3h");
  expect(snoozedFor(now + 2 * 24 * 3_600_000, now)).toBe("Snoozed for 2d");
  // Linear's `XSt` only says "a few more seconds" while the time is under a minute: a snooze one minute away names it.
  expect(unsnoozedAgo(now - 2 * 3_600_000, now)).toBe("Unsnoozed 2h");
});
