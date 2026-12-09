import { describe, expect, test } from "bun:test";
import { badgeCount, badgeStyle, parseSidebarPrefs, SIDEBAR_PREFS } from "./sidebar-menus";

describe("sidebar preferences", () => {
  test("a count shows as Linear's: up to 99, then 99+", () => {
    expect(badgeCount(7)).toBe("7");
    expect(badgeCount(99)).toBe("99");
    expect(badgeCount(100)).toBe("99+");
  });

  test("an older stored shape keeps its choices and takes defaults for the new fields", () => {
    const prefs = parseSidebarPrefs({ collapsed: ["views"], inbox: "WithNotifications", myIssues: "MoreMenu" });
    expect(prefs).toEqual({ ...SIDEBAR_PREFS, collapsed: ["views"], inbox: "WithNotifications", myIssues: "MoreMenu" });
  });

  test("order keeps known items once each and appends any missing", () => {
    expect(parseSidebarPrefs({ order: ["epics", "bogus", "epics", "inbox"] }).order).toEqual(["epics", "inbox", "myIssues"]);
  });

  test("Inbox can't be hidden and the others can't wait for a badge", () => {
    const prefs = parseSidebarPrefs({ inbox: "MoreMenu", epics: "WithNotifications" });
    expect([prefs.inbox, prefs.epics]).toEqual(["Always", "Always"]);
  });

  test("Default follows the sidebar's default badge style", () => {
    expect(badgeStyle({ ...SIDEBAR_PREFS, defaultBadge: "Dot" })).toBe("Dot");
    expect(badgeStyle({ ...SIDEBAR_PREFS, badge: "None", defaultBadge: "Dot" })).toBe("None");
  });
});
