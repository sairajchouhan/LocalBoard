import { describe, expect, test } from "bun:test";
import { AUTO_ASSIGN_DEFAULTS, AUTO_ASSIGN_LABELS, branchCopyStartStatus, parseAutoAssign } from "./auto-assign";
import {
  DEFAULT_HOME_VIEW,
  HOME_VIEW_OPTIONS,
  parseHomeView,
  parseLastVisited,
  resolveHomePlace,
} from "./home-view";
import { THEME_DEFAULT, THEME_KEY, THEME_OPTIONS, parseTheme, resolveTheme } from "./theme";
import { applyTheme, installTheme } from "@/client/lib/theme";
import { legacyPlace } from "@/client/routes/tree";
import { isBranchBypassHotkey } from "@/client/features/navigation/shortcuts";
import { copyAltNames } from "@/client/features/issue/issue-copy";
import { COMMAND_ALT_NAMES } from "@/client/features/navigation/command-names";
import type { Board } from "./issue-model";

const boardWithStarted: Board = {
  id: 1,
  name: "Engineering",
  columns: [
    { name: "Backlog", statuses: [{ id: "backlog", name: "Backlog", category: "new" }] },
    { name: "Todo", statuses: [{ id: "todo", name: "To Do", category: "new" }] },
    {
      name: "In Progress",
      statuses: [
        { id: "doing", name: "In Progress", category: "indeterminate" },
        { id: "review", name: "In Review", category: "indeterminate" },
      ],
    },
    { name: "Done", statuses: [{ id: "done", name: "Done", category: "done" }] },
  ],
};

const boardWithoutStarted: Board = {
  id: 2,
  name: "Triage",
  columns: [
    { name: "Todo", statuses: [{ id: "todo", name: "To Do", category: "new" }] },
    { name: "Done", statuses: [{ id: "done", name: "Done", category: "done" }] },
  ],
};

describe("branch copy starts work (#1)", () => {
  test("startIssueOnGitBranchCopy is off by default and parsed strictly", () => {
    expect(AUTO_ASSIGN_DEFAULTS.startIssueOnGitBranchCopy).toBe(false);
    expect(parseAutoAssign(null)).toEqual({
      autoAssignToSelf: false,
      assignToSelfWhenStarted: false,
      startIssueOnGitBranchCopy: false,
    });
    expect(parseAutoAssign({ startIssueOnGitBranchCopy: "yes" }).startIssueOnGitBranchCopy).toBe(false);
    expect(parseAutoAssign({ startIssueOnGitBranchCopy: true }).startIssueOnGitBranchCopy).toBe(true);
    expect(AUTO_ASSIGN_LABELS.startIssueOnGitBranchCopy.name).toBe("On git branch copy, move issue to started status");
  });

  test("moves unstarted issue to the space's first started status when enabled", () => {
    const prefs = { startIssueOnGitBranchCopy: true };
    expect(branchCopyStartStatus({ status: "backlog" }, boardWithStarted, prefs)?.id).toBe("doing");
    expect(branchCopyStartStatus({ status: "todo" }, boardWithStarted, prefs)?.id).toBe("doing");
  });

  test("no-ops when off, bypassed with Alt, already started/done, or workflow has no started status", () => {
    const on = { startIssueOnGitBranchCopy: true };
    const off = { startIssueOnGitBranchCopy: false };
    expect(branchCopyStartStatus({ status: "todo" }, boardWithStarted, off)).toBeUndefined();
    expect(branchCopyStartStatus({ status: "todo" }, boardWithStarted, on, true)).toBeUndefined();
    expect(branchCopyStartStatus({ status: "doing" }, boardWithStarted, on)).toBeUndefined();
    expect(branchCopyStartStatus({ status: "review" }, boardWithStarted, on)).toBeUndefined();
    expect(branchCopyStartStatus({ status: "done" }, boardWithStarted, on)).toBeUndefined();
    expect(branchCopyStartStatus({ status: "todo" }, boardWithoutStarted, on)).toBeUndefined();
    expect(branchCopyStartStatus({ status: "todo" }, undefined, on)).toBeUndefined();
  });

  test("Alt/Option bypass hotkey and Linear alt labels", () => {
    expect(copyAltNames["git branch name"]).toBe("Copy git branch without side effects");
    expect(COMMAND_ALT_NAMES["copy-branch"]).toBe("Copy git branch without side effects");
    expect(
      isBranchBypassHotkey({ code: "Period", shiftKey: true, altKey: true, metaKey: true, ctrlKey: false }, true),
    ).toBe(true);
    expect(
      isBranchBypassHotkey({ code: "Period", shiftKey: true, altKey: true, metaKey: false, ctrlKey: true }, false),
    ).toBe(true);
    expect(
      isBranchBypassHotkey({ code: "Period", shiftKey: true, altKey: false, metaKey: true, ctrlKey: false }, true),
    ).toBe(false);
    expect(
      isBranchBypassHotkey({ code: "Comma", shiftKey: true, altKey: true, metaKey: true, ctrlKey: false }, true),
    ).toBe(false);
  });
});

describe("interface theme override (#8)", () => {
  test("parses and resolves system, light, and dark preferences", () => {
    expect(THEME_DEFAULT).toBe("system");
    expect(THEME_OPTIONS.map((o) => o.name)).toEqual(["System preference", "Light", "Dark"]);
    expect(parseTheme(null)).toBe("system");
    expect(parseTheme("unknown")).toBe("system");
    expect(parseTheme("light")).toBe("light");
    expect(parseTheme("dark")).toBe("dark");
    expect(parseTheme('"dark"')).toBe("dark");

    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });

  test("applyTheme and installTheme update data-theme and follow matchMedia only when set to system", () => {
    const meta = { content: "#FFFFFF" };
    const doc = {
      documentElement: { dataset: {} as Record<string, string> },
      head: { querySelectorAll: () => [meta] },
    } as unknown as Document;

    let systemDark = false;
    const mediaListeners = new Set<() => void>();
    const storageListeners = new Set<(event: Event) => void>();
    const win = {
      matchMedia: () => ({
        get matches() {
          return systemDark;
        },
        addEventListener: (_: string, fn: () => void) => mediaListeners.add(fn),
        removeEventListener: (_: string, fn: () => void) => mediaListeners.delete(fn),
      }),
      addEventListener: (_: string, fn: (event: Event) => void) => storageListeners.add(fn),
      removeEventListener: (_: string, fn: (event: Event) => void) => storageListeners.delete(fn),
    };

    const previousStorage = globalThis.localStorage;
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
    });

    const cleanup = installTheme(win as unknown as Window, doc);
    try {
      expect(doc.documentElement.dataset.theme).toBe("light");
      expect(meta.content).toBe("#FFFFFF");

      systemDark = true;
      for (const fn of mediaListeners) fn();
      expect(doc.documentElement.dataset.theme).toBe("dark");
      expect(meta.content).toBe("#0B0B0E");

      // Explicit light override persists across OS media changes via storage sync.
      store.set(THEME_KEY, "light");
      for (const fn of storageListeners) fn({ key: THEME_KEY } as StorageEvent);
      expect(doc.documentElement.dataset.theme).toBe("light");

      systemDark = false;
      for (const fn of mediaListeners) fn();
      systemDark = true;
      for (const fn of mediaListeners) fn();
      expect(doc.documentElement.dataset.theme).toBe("light");

      expect(applyTheme("dark", doc, false)).toBe("dark");
      expect(doc.documentElement.dataset.theme).toBe("dark");
      expect(meta.content).toBe("#0B0B0E");
    } finally {
      cleanup();
      Object.defineProperty(globalThis, "localStorage", { configurable: true, value: previousStorage });
    }
  });
});

describe("default home view (#13)", () => {
  test("parses home view and last visited safely", () => {
    expect(DEFAULT_HOME_VIEW).toBe("last-visited");
    expect(HOME_VIEW_OPTIONS.map((o) => o.name)).toEqual([
      "Last visited",
      "Inbox",
      "My issues",
      "All issues",
      "Active issues",
      "Epics",
    ]);
    expect(parseHomeView("inbox")).toBe("inbox");
    expect(parseHomeView("epics")).toBe("epics");
    expect(parseHomeView("bogus")).toBe("last-visited");
    expect(parseLastVisited({ to: "board", board: 2, scope: "active" })).toEqual({
      to: "board",
      board: 2,
      scope: "active",
    });
    expect(parseLastVisited({ to: "board", board: 2, scope: "nope" })).toBeNull();
    expect(parseLastVisited({ to: "person", tab: "created" })).toEqual({ to: "person", tab: "created" });
    expect(parseLastVisited({ to: "inbox" })).toEqual({ to: "inbox" });
    expect(parseLastVisited({ to: "epics" })).toEqual({ to: "epics" });
  });

  test("resolves every home view option and falls back when a saved board or view is gone", () => {
    const base = {
      lastBoard: 1,
      scope: (id: number) => (id === 1 ? "all" : "active") as "all" | "active" | "backlog",
      hasBoard: (id: number) => id === 1 || id === 2,
      hasView: (id: string) => id === "v1",
      lastVisited: null,
    };
    expect(resolveHomePlace("inbox", base)).toEqual({ to: "inbox" });
    expect(resolveHomePlace("epics", base)).toEqual({ to: "epics" });
    expect(resolveHomePlace("my-issues", base)).toEqual({ to: "person", person: null, tab: "assigned" });
    expect(resolveHomePlace("all-issues", base)).toEqual({ to: "board", board: 1, scope: "all" });
    expect(resolveHomePlace("active-issues", base)).toEqual({ to: "board", board: 1, scope: "active" });
    expect(resolveHomePlace("last-visited", base)).toEqual({ to: "board", board: 1, scope: "all" });
    expect(resolveHomePlace("last-visited", { ...base, lastVisited: { to: "inbox" } })).toEqual({ to: "inbox" });
    expect(resolveHomePlace("last-visited", { ...base, lastVisited: { to: "epics" } })).toEqual({ to: "epics" });
    expect(resolveHomePlace("last-visited", { ...base, lastVisited: { to: "view", id: "v1" } })).toEqual({
      to: "view",
      id: "v1",
    });
    expect(resolveHomePlace("last-visited", { ...base, lastVisited: { to: "view", id: "deleted" } })).toEqual({
      to: "board",
      board: 1,
      scope: "all",
    });
    expect(
      resolveHomePlace("last-visited", { ...base, lastVisited: { to: "board", board: 99, scope: "backlog" } }),
    ).toEqual({ to: "board", board: 1, scope: "all" });
  });

  test("legacyPlace applies homePlace only on bare root / and never hijacks deep links or legacy query links", () => {
    const context = {
      issue: (key: string) => (key === "TEST-1" ? { key, boards: [1] } : undefined),
      currentKey: (key: string) => key,
      view: () => undefined,
      scope: () => "all" as const,
      lastBoard: () => 1,
      hasBoard: (id: number) => id === 1 || id === 2,
      homePlace: () => ({ to: "inbox" as const }),
    };
    expect(legacyPlace("/", {}, context)).toEqual({ to: "inbox" });
    expect(legacyPlace("/board/2/backlog", {}, context)).toBeUndefined();
    expect(legacyPlace("/issue/TEST-1", {}, context)).toBeUndefined();
    expect(legacyPlace("/my-issues", {}, context)).toBeUndefined();
    expect(legacyPlace("/inbox", {}, context)).toBeUndefined();
    // Legacy query addresses still win over default home view.
    expect(legacyPlace("/", { board: "2" }, context)).toEqual({ to: "board", board: 2, scope: "all" });
    expect(legacyPlace("/", { issue: "TEST-1" }, context)).toEqual({
      to: "board",
      board: 1,
      scope: "all",
      issue: "TEST-1",
    });
  });
});
