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
    // Jira records the status move and the label removal as two records a moment apart (measured on a sandbox issue), and
    // stamps both notifications to the same second, so both notes are closest to the first record.
    const events: MatchableActivity[] = [
      { id: "s1", at: "2026-12-11T15:26:32.172+05:30", actorName: "Kirtesh Suthar", fields: ["status", "resolution"] },
      { id: "l1", at: "2026-12-11T15:26:32.858+05:30", actorName: "Kirtesh Suthar", fields: ["labels"] },
    ];
    const unread = matchUnreadActivityIds(events, [
      { kind: "status", actorName: "Kirtesh Suthar", time: "2026-12-11T15:26:32.000+05:30" },
      { kind: "updated", actorName: "Kirtesh Suthar", time: "2026-12-11T15:26:32.000+05:30" },
    ]);
    expect([...unread].sort()).toEqual(["l1", "s1"]);
  });

  test("three notes at one moment claim three entries", () => {
    const events: MatchableActivity[] = [
      { id: "a", at: "2026-12-08T10:00:00Z", actorName: "Ana", fields: ["status"] },
      { id: "b", at: "2026-12-08T10:00:01Z", actorName: "Ana", fields: ["labels"] },
      { id: "c", at: "2026-12-08T10:00:02Z", actorName: "Ana", fields: ["assignee"] },
    ];
    const unread = matchUnreadActivityIds(events, [
      { kind: "status", actorName: "Ana", time: "2026-12-08T10:00:00Z" },
      { kind: "updated", actorName: "Ana", time: "2026-12-08T10:00:00Z" },
      { kind: "assigned", actorName: "Ana", time: "2026-12-08T10:00:00Z" },
    ]);
    expect([...unread].sort()).toEqual(["a", "b", "c"]);
  });

  test("a notification for one record highlights every row that record split into", () => {
    // One Jira changelog record lists its small fields two to a row, so a single notification can cover several rows.
    const oneRecord: MatchableActivity[] = [
      { id: "p1", at: "2026-12-08T10:00:00Z", actorName: "Ana", fields: ["priority"] },
      { id: "l1", at: "2026-12-08T10:00:00Z", actorName: "Ana", fields: ["labels"] },
      { id: "e1", at: "2026-12-08T10:00:00Z", actorName: "Ana", fields: ["estimate"] },
    ];
    const unread = matchUnreadActivityIds(oneRecord, [
      { kind: "updated", actorName: "Ana", time: "2026-12-08T10:00:00Z" },
    ]);
    expect([...unread].sort()).toEqual(["e1", "l1", "p1"]);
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
