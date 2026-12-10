import { describe, expect, test } from "bun:test";
import { buildConfluenceAiRuns, findSiblingPageBundles, isThirdPartyAssignment } from "./inbox-context";
import { summarizeJiraGroup, mergeJiraContexts } from "./inbox-jira-context";
import { describe as describeNote, type InboxItem, type InboxNote } from "./inbox-model";
import type { HistoryEntry } from "./jira-history";

const baseItem = (overrides: Partial<InboxItem> = {}): InboxItem => ({
  id: "ari:cloud:jira:site:issue/1",
  head: "n1",
  key: "VB-2870",
  title: "Test issue",
  url: "https://site.atlassian.net/browse/VB-2870",
  issueType: "Task",
  time: "2026-12-03T12:17:30Z",
  category: "watching",
  count: 1,
  others: [],
  actor: { name: "Hitesh" },
  kind: "updated",
  message: "Hitesh updated a task",
  preview: "",
  status: "QA",
  link: "https://site.atlassian.net/browse/VB-2870",
  commentId: "",
  unread: true,
  ...overrides,
});

describe("inbox-context & inbox-jira-context", () => {
  test("pairs AI Agent working-on-it and done comments into one atomic run", () => {
    const notes: InboxNote[] = [
      {
        id: "n-work",
        actor: { name: "Kirtesh" },
        kind: "comment",
        message: "Claude with Kirtesh commented on a page",
        preview: "Architect Agent Status: working on it. S5 Tickets",
        time: "2026-12-02T13:27:27Z",
        status: "",
        link: "",
        commentId: "c1",
        unread: true,
      },
      {
        id: "n-done",
        actor: { name: "Kirtesh" },
        kind: "comment",
        message: "Claude with Kirtesh commented on a page",
        preview: "Architect Agent Status: done. Created epic VP-3666 with VP-3668",
        time: "2026-12-02T13:32:48Z",
        status: "",
        link: "",
        commentId: "c2",
        unread: true,
      },
    ];
    const { runs, foldedCommentIds } = buildConfluenceAiRuns(notes);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.status).toBe("done");
    expect(runs[0]!.durationSeconds).toBe(321);
    expect(runs[0]!.jiraKeys).toEqual(["VP-3666", "VP-3668"]);
    expect(foldedCommentIds).toEqual(["c1"]);
  });

  test("bundles sibling Confluence pages created in a burst by the same author", () => {
    const items = [
      baseItem({ id: "p1", key: "", kind: "created", title: "VP-3524 inventory: Pipelines", time: "2026-12-01T18:00:00Z" }),
      baseItem({ id: "p2", key: "", kind: "created", title: "VP-3524 inventory: Front ends", time: "2026-12-01T17:57:00Z" }),
      baseItem({ id: "p3", key: "", kind: "created", title: "VP-3524 inventory: Preview APIs", time: "2026-12-01T17:54:00Z" }),
    ];
    const bundles = findSiblingPageBundles(items);
    expect(bundles.get("p1")?.map((i) => i.id)).toEqual(["p1", "p2", "p3"]);
  });

  test("a comment that answers another one reads as a reply, with the parent it answered", () => {
    const item = baseItem({
      kind: "comment",
      message: "Hitesh commented on a task",
      preview: "on it now",
      commentId: "10350",
      actor: { name: "Hitesh" },
    });
    const reply = (authorId: string, author: string) =>
      summarizeJiraGroup({
        item,
        notes: [],
        history: [],
        issue: { key: "KAN-16", status: "To Do" },
        currentUserId: "me",
        reply: { parentId: "10340", authorId, author, comment: "Can you check this?" },
      }).reply;
    expect(reply("me", "cloud sairaj")).toEqual({ actor: "Hitesh", author: "cloud sairaj", toYou: true, comment: "Can you check this?" });
    expect(reply("sam", "Sairaj Chouhan")).toEqual({ actor: "Hitesh", author: "Sairaj Chouhan", toYou: false, comment: "Can you check this?" });
    // A comment that answers nothing has no reply: it stays "commented".
    const plain = summarizeJiraGroup({ item, notes: [], history: [], issue: { key: "KAN-16", status: "To Do" }, currentUserId: "me" });
    expect(plain.reply).toBeUndefined();
  });

  test("a status change reads the same in the row's seeded summary as in its sentence", () => {
    const item = baseItem({
      kind: "status",
      message: "Hitesh Shetty changed a task from To Do to In Progress",
      status: "In Progress",
      actor: { name: "Hitesh Shetty" },
      time: "2026-12-10T13:20:42Z",
    });
    const ctx = summarizeJiraGroup({ item, notes: [], history: [], issue: { key: "KAN-353", status: "In Progress" } });
    expect(ctx.netStatusDelta).toEqual({ from: "To Do", to: "In Progress" });
    expect(ctx.summaryLine).toBe("Moved to In Progress by Hitesh Shetty");
    expect(ctx.summaryLine).toBe(describeNote(item));
  });

  test("a mention with no comment text leaves the wording to the sentence that knows where it was", () => {
    const mention = (message: string, preview: string) =>
      baseItem({ kind: "mentioned", message, preview, actor: { name: "Sairaj Chouhan" }, time: "2026-12-10T13:20:21Z" });
    const description = summarizeJiraGroup({
      item: mention("Sairaj Chouhan mentioned you on a task", ""),
      notes: [],
      history: [],
      issue: { key: "KAN-350", status: "To Do" },
    });
    expect(description.summaryLine).toBeUndefined();
    expect(description.mention?.comment).toBe("");
    const comment = summarizeJiraGroup({
      item: mention("Sairaj Chouhan mentioned you in a comment", "look here"),
      notes: [],
      history: [],
      issue: { key: "KAN-349", status: "To Do" },
    });
    expect(comment.summaryLine).toBe("Sairaj mentioned you: look here");
  });

  test("names Jira's time tracking fields in the field-change table", () => {
    const history: HistoryEntry[] = [
      {
        id: "h1",
        at: "2026-12-03T12:15:08Z",
        actor: { id: "u1", name: "Hitesh" },
        items: [
          { field: "timeoriginalestimate", fieldId: "timeoriginalestimate", from: "3600", fromText: "1h", to: "10800", toText: "3h" },
        ],
      },
    ];
    const ctx = summarizeJiraGroup({
      item: baseItem({ time: "2026-12-03T12:15:30Z" }),
      notes: [],
      history,
      issue: { key: "VB-2870", status: "QA" },
    });
    expect(ctx.fieldDiffs.map((d) => d.field)).toEqual(["Original estimate"]);
  });

  test("suppresses bot-label ping-pong (+/-agent-working) as net-zero noise", () => {
    const history: HistoryEntry[] = [
      {
        id: "h1",
        at: "2026-12-03T12:15:08Z",
        actor: { id: "u1", name: "Hitesh" },
        items: [{ field: "labels", fieldId: "labels", from: null, fromText: "aisdlc", to: null, toText: "agent-working aisdlc" }],
      },
      {
        id: "h2",
        at: "2026-12-03T12:17:30Z",
        actor: { id: "u1", name: "Hitesh" },
        items: [{ field: "labels", fieldId: "labels", from: null, fromText: "agent-working aisdlc", to: null, toText: "aisdlc" }],
      },
    ];
    const ctx = summarizeJiraGroup({
      item: baseItem(),
      notes: [],
      history,
      issue: { key: "VB-2870", status: "QA" },
    });
    expect(ctx.suppressedReason).toBe("Bot label toggled on & off (net 0)");
    expect(ctx.fieldDiffs.some((d) => d.netZero)).toBe(true);
  });

  test("suppresses net-zero status bounces and detects third-party self-assignments", () => {
    const notes: InboxNote[] = [
      {
        id: "s1",
        actor: { name: "Sahil" },
        kind: "status",
        message: "Sahil changed a bug from To Do to In Progress",
        preview: "",
        time: "2026-11-26T11:47:18Z",
        status: "In Progress",
        link: "",
        commentId: "",
        unread: true,
      },
      {
        id: "s2",
        actor: { name: "Sahil" },
        kind: "status",
        message: "Sahil changed a bug from In Progress to To Do",
        preview: "",
        time: "2026-11-26T11:50:53Z",
        status: "To Do",
        link: "",
        commentId: "",
        unread: true,
      },
    ];
    const ctx = summarizeJiraGroup({
      item: baseItem({ key: "DRFT-981", kind: "status", message: notes[1]!.message, time: notes[1]!.time, status: "To Do" }),
      notes,
      history: [],
      issue: { key: "DRFT-981", status: "To Do" },
    });
    expect(ctx.suppressedReason).toBe("Net-zero status bounce");
    expect(isThirdPartyAssignment({ kind: "updated", message: "Sahil assigned a bug to Sahil" })).toBe(true);
    expect(isThirdPartyAssignment({ kind: "assigned", message: "Hitesh assigned a bug to you" })).toBe(false);
  });

  test("detects replied mentions, settled PRs, attachment bursts, and comment-edit diffs", () => {
    const ctx = summarizeJiraGroup({
      item: baseItem({
        key: "VB-2871",
        kind: "mentioned",
        message: "Kirtesh mentioned you in a comment",
        preview: "Code review done. PR #694 is approved.",
        time: "2026-12-03T06:22:02Z",
      }),
      notes: [],
      history: [
        {
          id: "h1",
          at: "2026-12-03T06:21:00Z",
          actor: { id: "u1", name: "Kirtesh" },
          items: [
            { field: "Attachment", fieldId: "attachment", from: null, fromText: null, to: "1", toText: "a.png" },
            { field: "Attachment", fieldId: "attachment", from: null, fromText: null, to: "2", toText: "b.png" },
          ],
        },
      ],
      issue: {
        key: "VB-2871",
        status: "Ready to Deploy",
        statusCategory: "done",
        prs: [{ number: "#694", status: "merged" }],
        comments: [{ id: "c9", authorId: "me-1", authorName: "Alex", created: "2026-12-03T06:30:00Z" }],
      },
      currentUserId: "me-1",
    });
    expect(ctx.settled).toBe(true);
    expect(ctx.mention?.repliedByMe).toBe(true);
    expect(ctx.attachmentsAdded).toBe(2);
    expect(ctx.stateBadge?.label).toBe("Replied");

    const edited = summarizeJiraGroup({
      item: baseItem({
        key: "DRFT-993",
        kind: "updated",
        message: "Sahil updated the comment on a bug",
        preview: "Fix is up and checked by hand on dev11.",
        time: "2026-12-02T15:38:12Z",
      }),
      notes: [],
      history: [],
      previousCommentBody: "Fix is up in PR #3028.",
    });
    expect(edited.commentDiff?.words.some((w) => w.kind === "del")).toBe(true);
    expect(edited.commentDiff?.words.some((w) => w.kind === "add")).toBe(true);
  });

  test("a mirrored card keeps the row's blocks when the read lands, and fills in only its details", () => {
    const notes: InboxNote[] = [
      {
        id: "n1",
        actor: { name: "Kirtesh" },
        kind: "mentioned",
        message: "Kirtesh mentioned you in a comment",
        preview: "Can you check the deploy?",
        time: "2026-12-03T06:22:02Z",
        status: "",
        link: "",
        commentId: "c1",
        unread: true,
      },
    ];
    const item = baseItem({
      key: "VB-2871",
      kind: "mentioned",
      message: notes[0]!.message,
      preview: notes[0]!.preview,
      time: notes[0]!.time,
      status: "",
    });
    // What the pane paints with the issue: the mention, and the status the mirror already knows.
    const base = summarizeJiraGroup({
      item,
      notes,
      history: [],
      issue: { key: "VB-2871", status: "In Progress", statusCategory: "indeterminate", prs: [] },
    });
    // What the read adds: both pull requests, the changelog's field changes, a settled status, and an attachment burst
    // the history holds but the row's notes do not.
    const enriched = summarizeJiraGroup({
      item,
      notes,
      history: [
        {
          id: "h1",
          at: "2026-12-03T06:21:00Z",
          actor: { id: "u1", name: "Kirtesh" },
          items: [
            { field: "Attachment", fieldId: "attachment", from: null, fromText: null, to: "1", toText: "a.png" },
            { field: "Attachment", fieldId: "attachment", from: null, fromText: null, to: "2", toText: "b.png" },
            { field: "priority", fieldId: "priority", from: "3", fromText: "Medium", to: "2", toText: "High" },
          ],
        },
      ],
      issue: {
        key: "VB-2871",
        status: "Ready to Deploy",
        statusCategory: "done",
        resolution: "Fixed",
        prs: [{ number: "#694", status: "merged" }],
      },
    });
    expect(enriched.milestone).toBeDefined();
    expect(enriched.fieldDiffs.length).toBeGreaterThan(0);

    const merged = mergeJiraContexts(base, enriched);
    expect(merged.mention?.comment).toBe("Can you check the deploy?");
    // The block stays the row's; only its state line upgrades ("Awaiting reply" → "Issue settled") with the live issue.
    expect(merged.mention?.issueSettled).toBe(true);
    // The read's attachment-only milestone would be a block that appeared after the issue painted: it stays a field change.
    expect(merged.milestone).toBeUndefined();
    // Details that sit inside the row's own lines still upgrade.
    expect(merged.prs).toEqual(enriched.prs);
    expect(merged.fieldDiffs).toEqual(enriched.fieldDiffs);
    expect(merged.stateBadge?.label).toBe("Ready to Deploy");
    expect(merged.attachmentsAdded).toBe(2);
  });

  test("a status move keeps its milestone and upgrades its wording from the read", () => {
    const notes: InboxNote[] = [
      {
        id: "s1",
        actor: { name: "Sahil" },
        kind: "status",
        message: "Sahil changed a bug from Doing to Done",
        preview: "",
        time: "2026-11-26T11:47:18Z",
        status: "Doing",
        link: "",
        commentId: "",
        unread: true,
      },
    ];
    const item = baseItem({ key: "DRFT-1021", kind: "status", message: notes[0]!.message, time: notes[0]!.time, status: "Doing" });
    const base = summarizeJiraGroup({ item, notes, history: [], issue: { key: "DRFT-1021", status: "Doing" } });
    const enriched = summarizeJiraGroup({
      item,
      notes,
      history: [],
      issue: {
        key: "DRFT-1021",
        status: "Ready to Deploy",
        statusCategory: "done",
        resolution: "Fixed",
        prs: [{ number: "#3046", status: "merged" }],
      },
    });
    const merged = mergeJiraContexts(base, enriched);
    expect(merged.milestone?.fromStatus).toBe("Doing");
    expect(merged.milestone?.toStatus).toBe("Done");
    expect(merged.milestone?.resolution).toBe("Fixed");
    expect(merged.stateBadge?.label).toBe("Ready to Deploy · PR merged");
    expect(merged.actionHint).toBe("Settled — no action needed.");
  });

  test("a comment deleted after Jira sent its notification is said to be gone", () => {
    const live = summarizeJiraGroup({
      item: baseItem({ kind: "comment", message: "Hitesh commented on a task", commentId: "10101" }),
      notes: [],
      history: [],
      issue: { key: "VB-2870", comments: [{ id: "10101", created: "2026-12-03T12:17:30Z" }] },
    });
    expect(live.commentDeleted).toBe(false);

    const deleted = summarizeJiraGroup({
      item: baseItem({ kind: "comment", message: "Hitesh commented on a task", commentId: "10101" }),
      notes: [],
      history: [],
      issue: { key: "VB-2870", comments: [] },
    });
    expect(deleted.commentDeleted).toBe(true);

    // An issue whose comments couldn't be read says nothing either way.
    const unknown = summarizeJiraGroup({
      item: baseItem({ kind: "comment", message: "Hitesh commented on a task", commentId: "10101" }),
      notes: [],
      history: [],
      issue: { key: "VB-2870" },
    });
    expect(unknown.commentDeleted).toBe(false);
  });
});
