import { describe, expect, test } from "bun:test";
import {
  ACTIVITY_HIGHLIGHT_MS,
  highlightTimeline,
  matchActivityAnchor,
  matchUnreadActivityIds,
  type MatchableActivity,
} from "./anchor-highlight";
import { activityRows, type PropertyActivity } from "../issue/issue-activity";

describe("non-comment activity notification reveal and multi-event matching", () => {
  const events: MatchableActivity[] = [
    { id: "e1", at: "2026-12-08T10:00:00Z", actorName: "Alice", fields: ["status"] },
    { id: "e2", at: "2026-12-08T10:02:00Z", actorName: "Bob", fields: ["labels"] },
    { id: "e3", at: "2026-12-08T10:02:05Z", actorName: "Alice", fields: ["assignee"] },
  ];

  test("matches status, assignee, label/update, and created notifications to exact Activity anchors", () => {
    expect(
      matchActivityAnchor(events, { kind: "status", actorName: "Alice", time: "2026-12-08T10:00:12Z" }, true),
    ).toBe("activity-e1");
    expect(
      matchActivityAnchor(events, { kind: "updated", actorName: "Bob", time: "2026-12-08T10:02:10Z" }, true),
    ).toBe("activity-e2");
    expect(
      matchActivityAnchor(events, { kind: "assigned", actorName: "Alice", time: "2026-12-08T10:02:10Z" }, true),
    ).toBe("activity-e3");
    expect(
      matchActivityAnchor(events, { kind: "created", actorName: "Alice", time: "2026-12-08T09:00:00Z" }, true),
    ).toBe("issue-created");
  });

  test("matches all unread non-comment notes in a stacked notification", () => {
    const unread = matchUnreadActivityIds(events, [
      { kind: "updated", actorName: "Bob", time: "2026-12-08T10:02:08Z" },
      { kind: "assigned", actorName: "Alice", time: "2026-12-08T10:02:10Z" },
      { kind: "comment", actorName: "Bob", time: "2026-12-08T10:03:00Z", commentId: "c99" },
    ]);
    expect([...unread].sort()).toEqual(["e2", "e3"]);
  });

  test("one notification covering an edit made at one moment highlights every entry, not one twice", () => {
    // Jira records a status move and a label removal as two entries at the same second, and notifies for each.
    const sameMoment: MatchableActivity[] = [
      { id: "s1", at: "2026-12-08T10:00:00Z", actorName: "Kirtesh Suthar", fields: ["status", "resolution"] },
      { id: "l1", at: "2026-12-08T10:00:00Z", actorName: "Kirtesh Suthar", fields: ["labels"] },
    ];
    const unread = matchUnreadActivityIds(sameMoment, [
      { kind: "status", actorName: "Kirtesh Suthar", time: "2026-12-08T10:00:00Z" },
      { kind: "updated", actorName: "Kirtesh Suthar", time: "2026-12-08T10:00:00Z" },
    ]);
    expect([...unread].sort()).toEqual(["l1", "s1"]);
  });

  test("three notes at one moment claim three entries", () => {
    const sameMoment: MatchableActivity[] = [
      { id: "a", at: "2026-12-08T10:00:00Z", actorName: "Ana", fields: ["status"] },
      { id: "b", at: "2026-12-08T10:00:00Z", actorName: "Ana", fields: ["labels"] },
      { id: "c", at: "2026-12-08T10:00:00Z", actorName: "Ana", fields: ["assignee"] },
    ];
    const unread = matchUnreadActivityIds(sameMoment, [
      { kind: "status", actorName: "Ana", time: "2026-12-08T10:00:00Z" },
      { kind: "updated", actorName: "Ana", time: "2026-12-08T10:00:00Z" },
      { kind: "assigned", actorName: "Ana", time: "2026-12-08T10:00:00Z" },
    ]);
    expect([...unread].sort()).toEqual(["a", "b", "c"]);
  });

  test("activity highlight timeline uses 2000ms duration matching Linear", () => {
    const scheduled: { ms: number; run: () => void }[] = [];
    const phases: (string | undefined)[] = [];
    const tl = highlightTimeline(
      (p) => phases.push(p),
      {
        setTimeout: (run, ms) => {
          scheduled.push({ run, ms });
          return scheduled.length;
        },
        clearTimeout: () => {},
      },
      ACTIVITY_HIGHLIGHT_MS,
    );
    tl.start();
    expect(phases).toEqual(["in"]);
    expect(scheduled[0]?.ms).toBe(2000);
    scheduled[0]!.run();
    expect(phases).toEqual(["in", "out"]);
  });
});

describe("rapid same-actor small property edit coalescing", () => {
  const actor = { id: "u1", name: "Sairaj" };
  const mk = (id: string, field: PropertyActivity["field"], at: string, before: unknown, after: unknown): PropertyActivity => ({
    id,
    field,
    before,
    after,
    actor,
    at,
  });

  test("coalesces distinct small fields edited within 60s by the same actor into one multi row", () => {
    const rows = activityRows([
      mk("p1", "priority", "2026-12-08T10:00:00Z", "Medium", "High"),
      mk("l1", "labels", "2026-12-08T10:00:12Z", [], ["Bug"]),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.field).toBe("multi");
    expect(rows[0]!.events.map((e) => e.field)).toEqual(["priority", "labels"]);
    expect(rows[0]!.at).toBe("2026-12-08T10:00:12Z");
  });

  test("does not coalesce across a comment break or past 60s", () => {
    const separatedByComment = activityRows(
      [
        mk("p1", "priority", "2026-12-08T10:00:00Z", "Medium", "High"),
        mk("l1", "labels", "2026-12-08T10:00:12Z", [], ["Bug"]),
      ],
      ["2026-12-08T10:00:05Z"],
    );
    expect(separatedByComment).toHaveLength(2);

    const farApart = activityRows([
      mk("p1", "priority", "2026-12-08T10:00:00Z", "Medium", "High"),
      mk("l1", "labels", "2026-12-08T10:05:00Z", [], ["Bug"]),
    ]);
    expect(farApart).toHaveLength(2);
  });
});
