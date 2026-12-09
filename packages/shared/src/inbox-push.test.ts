import { expect, test } from "bun:test";
import type { InboxItem } from "./inbox-model";
import { DEFAULT_PUSH, newPushes, parsePushTarget, PUSH_TARGET_PARAM, pushTargetOf } from "./inbox-push";

test("a push target carries the exact issue, comment and page the click was shown for", () => {
  const target = pushTargetOf({
    id: "n-1",
    key: "TEST-1",
    head: "n-1",
    document: "page-1",
    commentId: "20201",
    unread: true,
  });
  expect(target).toEqual({
    id: "n-1",
    key: "TEST-1",
    head: "n-1",
    document: "page-1",
    commentId: "20201",
    unread: true,
  });
  expect(parsePushTarget(JSON.stringify(target))).toEqual(target);
});

test("a push target leaves out empty anchors and the notification's text", () => {
  const item = {
    id: "n-1",
    key: "TEST-1",
    head: "n-1",
    document: "",
    commentId: "",
    unread: false,
    title: "Secret title",
    preview: "A comment body",
  };
  const target = pushTargetOf(item);
  expect(target).toEqual({ id: "n-1", key: "TEST-1", head: "n-1" });
  expect(JSON.stringify(target)).not.toContain("Secret title");
  expect(JSON.stringify(target)).not.toContain("A comment body");
});

test("the URL parameter is stable and named for the worker to write and the page to read", () => {
  expect(PUSH_TARGET_PARAM).toBe("push");
});

test("a malformed or incomplete target is refused rather than opening somewhere else", () => {
  expect(parsePushTarget(undefined)).toBeUndefined();
  expect(parsePushTarget("")).toBeUndefined();
  expect(parsePushTarget("not json")).toBeUndefined();
  expect(parsePushTarget("null")).toBeUndefined();
  expect(parsePushTarget("[]")).toBeUndefined();
  expect(parsePushTarget('{"key":"TEST-1"}')).toBeUndefined();
  expect(parsePushTarget('{"id":"n-1"}')).toBeUndefined();
  expect(parsePushTarget('{"id":"","key":"TEST-1"}')).toBeUndefined();
  expect(parsePushTarget('{"id":1,"key":"TEST-1"}')).toBeUndefined();
  // Unknown fields are dropped, never forwarded.
  expect(parsePushTarget('{"id":"n-1","key":"TEST-1","target":"https://evil.example"}')).toEqual({
    id: "n-1",
    key: "TEST-1",
  });
});

test("a new comment or status change pushes under the default settings, as the settings show them on", () => {
  const note = (id: string, kind: "comment" | "status" | "reaction", message: string) =>
    ({ id, head: id, key: "TEST-1", kind, unread: true, actor: { name: "Ada Example" }, message }) as unknown as InboxItem;
  const items = [
    note("n-1", "comment", "Ada Example commented on TEST-1"),
    note("n-2", "status", "Ada Example changed the status of TEST-1"),
    note("n-3", "reaction", "Ada Example reacted to your comment"),
  ];
  const pushes = newPushes(items, {
    settings: { ...DEFAULT_PUSH, enabled: true },
    known: new Set(),
    local: {},
    priorityInbox: false,
    me: "Me Example",
    now: 0,
  });
  // Reactions are off by default, as in Linear.
  expect(pushes.map((push) => push.note.id)).toEqual(["n-1", "n-2"]);
});
