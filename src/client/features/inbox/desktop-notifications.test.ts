import { expect, test } from "bun:test";
import { shouldDeliverDesktopPush } from "./desktop-notifications";

test("shouldDeliverDesktopPush delivers on boards, issues, and background tabs, suppressing only when focused on Inbox", () => {
  expect(shouldDeliverDesktopPush("visible", true, true)).toBe(false);
  expect(shouldDeliverDesktopPush("visible", true, false)).toBe(true);
  expect(shouldDeliverDesktopPush("visible", false, true)).toBe(true);
  expect(shouldDeliverDesktopPush("hidden", false, true)).toBe(true);
  expect(shouldDeliverDesktopPush("hidden", true, true)).toBe(true);
});
