/**
 * Pure Jira notification enrichment, net-change reduction, and noise suppression.
 * Turns opaque "updated a bug", 6-in-15s attachment bursts, bot-label ping-pong,
 * and net-zero bounces into clear field diffs, milestone cards, and action cues.
 */
import { diffWords } from "./confluence-diff";
import {
  isThirdPartyAssignment,
  type JiraContext,
  type JiraFieldDiff,
  type JiraMentionState,
  type JiraMilestone,
  type StateBadge,
} from "./inbox-context";
import { statusChange, statusChangedBy, type InboxItem, type InboxNote } from "./inbox-model";
import { jiraFieldName } from "./jira-field-names";
import type { HistoryEntry } from "./jira-history";

const SETTLED_STATUS_RE = /\b(?:done|closed|resolved|ready to deploy|archived|cancelled|canceled|won't do)\b/i;
const BOT_LABELS = new Set(["agent-working", "ai-working", "bot-working"]);
const SKIP_FIELDS = new Set(["Rank", "Epic Color", "Issue color", "Key", "Epic Status", "Epic Name"]);

export type JiraIssueSnapshot = {
  key: string;
  status?: string;
  statusCategory?: string;
  resolution?: string;
  assignee?: string;
  priority?: string;
  prs?: { number: string; status: string; title?: string; url?: string }[];
  comments?: { id: string; authorId?: string; authorName?: string; created: string; bodyText?: string }[];
};

export type SummarizeJiraInput = {
  item: InboxItem;
  notes: readonly InboxNote[];
  history: readonly HistoryEntry[];
  issue?: JiraIssueSnapshot;
  currentUserId?: string;
  currentUserName?: string;
  previousCommentBody?: string;
  /** The comment this notification is about, when it answers another one (read from Jira by the server). */
  reply?: JiraReply;
};

/** A comment notification's comment as Jira holds it: the parent it answers, and the parent's author and text when the issue
 *  the app already read carries that comment. */
export type JiraReply = { parentId?: string; authorId?: string; author?: string; comment?: string };

const norm = (s: string | null | undefined) => (s ?? "").trim();

/** How much of the comment a reply answers the pane quotes: three lines of the card, as the comment card itself shows. */
const REPLY_QUOTE = 140;

function splitLabels(text: string | null | undefined): string[] {
  return norm(text) ? norm(text).split(/\s+/).filter(Boolean) : [];
}

function labelDelta(fromText: string | null, toText: string | null): { added: string[]; removed: string[] } {
  const before = new Set(splitLabels(fromText));
  const after = new Set(splitLabels(toText));
  return {
    added: [...after].filter((l) => !before.has(l)),
    removed: [...before].filter((l) => !after.has(l)),
  };
}

/** Extracts an emoji if Atlassian's reaction notification sentence or preview carries one. */
function extractReactionEmoji(note: Pick<InboxNote, "message" | "preview">): string | undefined {
  const m = note.message.match(/reacted\s+([^\s]+)\s+to/i);
  if (m?.[1] && !/^[a-z0-9]+$/i.test(m[1])) return m[1];
  const emoji = note.message.match(/(\p{Extended_Pictographic})/u);
  return emoji?.[1];
}

/** Reduces a Jira notification group + changelog + live issue snapshot into rich context. */
export function summarizeJiraGroup(input: SummarizeJiraInput): JiraContext {
  const { item, history, issue, currentUserId, currentUserName } = input;
  const notes = input.notes.length ? [...input.notes] : [
    {
      id: item.head,
      actor: item.actor,
      kind: item.kind,
      message: item.message,
      preview: item.preview,
      time: item.time,
      status: item.status,
      link: item.link,
      commentId: item.commentId,
      unread: item.unread,
    },
  ];
  const chronoNotes = [...notes].sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
  const currentStatus = norm(issue?.status) || norm(item.status);
  const currentStatusCategory = norm(issue?.statusCategory);
  const settled =
    currentStatusCategory === "done" ||
    SETTLED_STATUS_RE.test(currentStatus) ||
    SETTLED_STATUS_RE.test(norm(issue?.resolution));
  const prs = issue?.prs ?? [];
  const hasMergedPr = prs.some((p) => /merged/i.test(p.status));
  // Jira keeps the notification of a comment its author deleted, and sends none for the deletion itself: the comments Jira
  // still has are the only word on it (D8). Nothing is said when they couldn't be read.
  const commentDeleted = !!item.commentId && !!issue?.comments && !issue.comments.some((c) => c.id === item.commentId);

  // --- 1. Net status delta & net-zero bounce detection ---
  const statusNotes = chronoNotes.filter((n) => n.kind === "status");
  let netStatusDelta: { from: string; to: string } | undefined;
  let isNetZeroBounce = false;
  if (statusNotes.length > 0) {
    const firstMove = statusChange(statusNotes[0]!);
    const lastMove = statusChange(statusNotes[statusNotes.length - 1]!);
    if (firstMove && lastMove) {
      if (firstMove.from.toLowerCase() === lastMove.to.toLowerCase()) {
        const spanMs = Date.parse(statusNotes[statusNotes.length - 1]!.time) - Date.parse(statusNotes[0]!.time);
        if (Number.isFinite(spanMs) && spanMs <= 30 * 60_000) isNetZeroBounce = true;
      } else {
        netStatusDelta = { from: firstMove.from, to: lastMove.to };
      }
    }
  }

  // --- 2. Changelog inspection near the group's notification timestamps ---
  const times = chronoNotes.map((n) => Date.parse(n.time)).filter(Number.isFinite);
  const minTime = times.length ? Math.min(...times) - 15 * 60_000 : 0;
  const maxTime = times.length ? Math.max(...times) + 2 * 60_000 : Date.now();
  const relevantHistory = history.filter((h) => {
    const t = Date.parse(h.at);
    return Number.isFinite(t) && t >= minTime && t <= maxTime;
  });

  const fieldDiffs: JiraFieldDiff[] = [];
  let attachmentsAdded = 0;
  const addedChildren = new Set<string>();
  const botLabelNet = new Map<string, number>();
  let nonBotFieldChanges = 0;

  for (const h of relevantHistory) {
    const actor = h.actor?.name ?? "Someone";
    for (const change of h.items) {
      if (SKIP_FIELDS.has(change.field)) continue;
      const fid = change.fieldId ?? change.field;
      if (fid === "attachment" || change.field === "Attachment") {
        if (change.toText || change.to) {
          attachmentsAdded++;
          nonBotFieldChanges++;
        }
        continue;
      }
      if (fid === "labels") {
        const { added, removed } = labelDelta(change.fromText, change.toText);
        const realAdded = added.filter((l) => !BOT_LABELS.has(l));
        const realRemoved = removed.filter((l) => !BOT_LABELS.has(l));
        for (const b of added.filter((l) => BOT_LABELS.has(l))) botLabelNet.set(b, (botLabelNet.get(b) ?? 0) + 1);
        for (const b of removed.filter((l) => BOT_LABELS.has(l))) botLabelNet.set(b, (botLabelNet.get(b) ?? 0) - 1);
        if (realAdded.length || realRemoved.length) {
          nonBotFieldChanges++;
          fieldDiffs.push({
            field: "Labels",
            before: realRemoved.map((l) => `-${l}`).join(", ") || "—",
            after: realAdded.map((l) => `+${l}`).join(", ") || "—",
            actor,
            at: h.at,
          });
        }
        continue;
      }
      if (change.field === "Task" || change.field === "Issue Child" || change.field === "Link") {
        const target = norm(change.toText || change.to);
        if (target) {
          const m = target.match(/\b[A-Z][A-Z0-9_]+-\d+\b/);
          if (m) addedChildren.add(m[0]);
          nonBotFieldChanges++;
          fieldDiffs.push({
            field: change.field,
            before: norm(change.fromText || change.from) || "—",
            after: target,
            actor,
            at: h.at,
          });
        }
        continue;
      }
      const before = norm(change.fromText ?? change.from);
      const after = norm(change.toText ?? change.to);
      if (before === after) continue;
      if (fid === "description") {
        nonBotFieldChanges++;
        fieldDiffs.push({
          field: "Description",
          before: before ? `${before.slice(0, 70)}${before.length > 70 ? "…" : ""}` : "—",
          after: after ? `${after.slice(0, 70)}${after.length > 70 ? "…" : ""}` : "—",
          actor,
          at: h.at,
        });
        continue;
      }
      nonBotFieldChanges++;
      // Jira's time tracking fields arrive by id: the diff table names them as Jira's own UI does.
      const field = jiraFieldName(change.field);
      fieldDiffs.push({
        field: field[0] ? field[0].toUpperCase() + field.slice(1) : field,
        before: before || "—",
        after: after || "—",
        actor,
        at: h.at,
      });
    }
  }

  // Record any bot-label toggles explicitly as net-zero if they cancelled out.
  let onlyBotLabelPingPong = false;
  if (botLabelNet.size > 0) {
    const allZero = [...botLabelNet.values()].every((v) => v === 0);
    for (const [label, net] of botLabelNet) {
      fieldDiffs.push({
        field: "Labels",
        before: label,
        after: net === 0 ? `+${label} → -${label} (net 0)` : net > 0 ? `+${label}` : `-${label}`,
        actor: relevantHistory[relevantHistory.length - 1]?.actor?.name ?? "Bot",
        at: relevantHistory[relevantHistory.length - 1]?.at ?? item.time,
        netZero: net === 0,
      });
    }
    if (allZero && nonBotFieldChanges === 0 && notes.every((n) => n.kind === "updated")) {
      onlyBotLabelPingPong = true;
    }
  }

  if (attachmentsAdded > 0) {
    fieldDiffs.push({
      field: "Attachments",
      before: "—",
      after: `+${attachmentsAdded} file${attachmentsAdded === 1 ? "" : "s"}`,
      actor: relevantHistory[relevantHistory.length - 1]?.actor?.name ?? item.actor?.name ?? "Someone",
      at: relevantHistory[relevantHistory.length - 1]?.at ?? item.time,
    });
  }

  // --- 3. Identify suppressed notes & overall noise ---
  const suppressedNoteIds: string[] = [];
  for (const n of notes) {
    if (isThirdPartyAssignment(n)) suppressedNoteIds.push(n.id);
  }
  const allThirdPartyAssign = notes.length > 0 && notes.every((n) => isThirdPartyAssignment(n));
  const nonCommentNotesOnly = notes.every((n) => n.kind === "status" || n.kind === "updated" || n.kind === "unassigned");

  let suppressedReason: string | undefined;
  if (onlyBotLabelPingPong) {
    suppressedReason = "Bot label toggled on & off (net 0)";
  } else if (isNetZeroBounce && nonCommentNotesOnly && nonBotFieldChanges <= statusNotes.length + 2) {
    suppressedReason = "Net-zero status bounce";
  } else if (allThirdPartyAssign && item.category === "watching") {
    suppressedReason = "Third-party self-assignment";
  }

  // --- 4. Cohesive Milestone Card (same actor shipping status + comment/attachments in burst) ---
  let milestone: JiraMilestone | undefined;
  const newestStatus = statusNotes[statusNotes.length - 1];
  const newestComment = [...chronoNotes].reverse().find((n) => n.kind === "comment" && n.preview);
  if (newestStatus || attachmentsAdded >= 2 || addedChildren.size > 0) {
    const move = newestStatus ? statusChange(newestStatus) : null;
    const sameActorComment =
      newestComment &&
      (!newestStatus ||
        ((newestComment.actor?.name ?? "") === (newestStatus.actor?.name ?? "") &&
          Math.abs(Date.parse(newestComment.time) - Date.parse(newestStatus.time)) <= 15 * 60_000))
        ? newestComment
        : undefined;
    milestone = {
      actor: newestStatus?.actor?.name ?? item.actor?.name ?? "Someone",
      at: newestStatus?.time ?? item.time,
      fromStatus: netStatusDelta?.from ?? move?.from,
      toStatus: netStatusDelta?.to ?? move?.to ?? currentStatus,
      resolution: issue?.resolution || undefined,
      comment: sameActorComment?.preview,
      attachmentsAdded,
      addedLinks: [...addedChildren],
      mergedCount: notes.length,
    };
  }

  // --- 5. Mention state (did I already reply? is the issue settled?) ---
  let mention: JiraMentionState | undefined;
  const mentionNote = [...chronoNotes].reverse().find((n) => n.kind === "mentioned");
  if (mentionNote) {
    const mentionMs = Date.parse(mentionNote.time);
    const repliedByMe = (issue?.comments ?? []).some((c) => {
      const isMe =
        (currentUserId && c.authorId === currentUserId) ||
        (currentUserName && c.authorName && c.authorName.toLowerCase() === currentUserName.toLowerCase());
      return !!isMe && Date.parse(c.created) > mentionMs;
    });
    mention = {
      actor: mentionNote.actor?.name ?? "Someone",
      at: mentionNote.time,
      comment: mentionNote.preview,
      repliedByMe,
      issueSettled: settled,
    };
  }

  // --- 6. Reply state (a comment that answers another one) ---
  // Jira words a reply "commented on a task": only the comment's `parentId` says it answers one. The row says "replied", as
  // Linear's comment notification does, and the pane names the comment it answered.
  const replyNote = [...chronoNotes].reverse().find((n) => n.kind === "comment");
  const reply = input.reply
    ? {
        actor: replyNote?.actor?.name ?? item.actor?.name ?? "Someone",
        ...(input.reply.author ? { author: input.reply.author } : {}),
        toYou: !!currentUserId && input.reply.authorId === currentUserId,
        ...(input.reply.comment ? { comment: input.reply.comment.slice(0, REPLY_QUOTE) } : {}),
      }
    : undefined;

  // --- 7. Comment-edit diff & Reaction emoji ---
  const commentEditNote = [...chronoNotes].reverse().find((n) => /updated the comment/i.test(n.message) && n.preview);
  const commentDiff =
    commentEditNote && input.previousCommentBody && input.previousCommentBody !== commentEditNote.preview
      ? {
          actor: commentEditNote.actor?.name ?? "Someone",
          at: commentEditNote.time,
          words: diffWords(input.previousCommentBody, commentEditNote.preview),
        }
      : undefined;

  const reactionNote = notes.find((n) => n.kind === "reaction");
  const reactionEmoji = reactionNote ? extractReactionEmoji(reactionNote) : undefined;

  // --- 8. Summary line, live state badge, and action hint ---
  const firstName = (name?: string) => (name?.trim().split(/\s+/)[0] || "Someone");
  const mergedPr = prs.find((p) => /merged/i.test(p.status));
  let summaryLine: string | undefined;
  let stateBadge: StateBadge | undefined;
  let actionHint: string | undefined;

  if (suppressedReason) {
    summaryLine = suppressedReason;
    stateBadge = { label: "Noise", tone: "muted" };
    actionHint = "No action needed.";
  } else if (mention) {
    const who = firstName(mention.actor);
    // A mention's own sentence says where it was ("in the description", "in a comment") when Jira's notification carries no
    // comment text, so no summary is made up here: `describe` words it, with the issue's type.
    summaryLine = mention.repliedByMe
      ? `${who} mentioned you · replied`
      : mention.issueSettled
        ? `${who} mentioned you · ${currentStatus || "Done"}`
        : mention.comment
          ? `${who} mentioned you: ${mention.comment.slice(0, 70)}`
          : undefined;
    stateBadge = mention.repliedByMe
      ? { label: "Replied", tone: "ok" }
      : mention.issueSettled
        ? { label: currentStatus || "Settled", tone: "ok" }
        : { label: "Needs reply", tone: "accent" };
    actionHint = mention.repliedByMe
      ? "You already replied after this mention."
      : mention.issueSettled
        ? `Issue is already ${currentStatus || "done"}${hasMergedPr ? " with PR merged" : ""}.`
        : `Reply to ${mention.actor}'s mention.`;
  } else if (addedChildren.size > 0) {
    const keys = [...addedChildren].join(", ");
    summaryLine = `${firstName(item.actor?.name)} added ${keys}`;
    stateBadge = currentStatus ? { label: currentStatus, tone: settled ? "ok" : "muted" } : undefined;
  } else if (netStatusDelta) {
    const actor = newestStatus?.actor?.name ?? item.actor?.name ?? "Someone";
    const prTail = mergedPr ? ` · PR ${mergedPr.number} merged` : "";
    const fileTail = !prTail && attachmentsAdded > 0 ? ` · +${attachmentsAdded} file${attachmentsAdded === 1 ? "" : "s"}` : "";
    summaryLine = `${statusChangedBy(actor, netStatusDelta.to)}${prTail}${fileTail}`;
    stateBadge = settled
      ? { label: hasMergedPr ? `${currentStatus} · PR merged` : currentStatus, tone: "ok" }
      : currentStatus
        ? { label: currentStatus, tone: "muted" }
        : undefined;
    actionHint = settled ? "Settled — no action needed." : undefined;
  } else if (attachmentsAdded > 0) {
    summaryLine = `${firstName(item.actor?.name)} added ${attachmentsAdded} file${attachmentsAdded === 1 ? "" : "s"}`;
    stateBadge = settled ? { label: currentStatus || "Done", tone: "ok" } : undefined;
  } else if (settled) {
    stateBadge = { label: hasMergedPr ? `${currentStatus} · PR merged` : currentStatus, tone: "ok" };
    actionHint = "Settled — no action needed.";
  }

  return {
    kind: "jira",
    key: item.key,
    ...(currentStatus ? { currentStatus } : {}),
    ...(currentStatusCategory ? { currentStatusCategory } : {}),
    ...(issue?.resolution ? { resolution: issue.resolution } : {}),
    ...(issue?.assignee ? { assignee: issue.assignee } : {}),
    ...(issue?.priority ? { priority: issue.priority } : {}),
    settled,
    prs,
    ...(netStatusDelta ? { netStatusDelta } : {}),
    fieldDiffs,
    attachmentsAdded,
    addedChildren: [...addedChildren],
    ...(milestone ? { milestone } : {}),
    ...(mention ? { mention } : {}),
    ...(reply ? { reply } : {}),
    ...(reactionEmoji ? { reactionEmoji } : {}),
    ...(commentDiff ? { commentDiff } : {}),
    ...(summaryLine ? { summaryLine } : {}),
    ...(stateBadge ? { stateBadge } : {}),
    ...(actionHint ? { actionHint } : {}),
    ...(suppressedReason ? { suppressedReason } : {}),
    suppressedNoteIds,
    commentDeleted,
  };
}

/**
 * The pane paints the notification card from what the row already carries (`base`), then the read fills it in
 * (`enriched`). The read may only change what sits inside rows the row's own facts already put on screen — chips, the
 * field-change list, the live status wording — never add or remove a block: a block that arrives after the issue has
 * painted would push the title and description under it. That block list is the row's: its status move, mention, comment
 * and low-signal reason come from the notifications/notes the feed already read.
 */
export function mergeJiraContexts(base: JiraContext, enriched: JiraContext): JiraContext {
  return {
    ...enriched,
    stateBadge: enriched.stateBadge ?? base.stateBadge,
    actionHint: enriched.actionHint ?? base.actionHint,
    mention: base.mention ? (enriched.mention ?? base.mention) : undefined,
    reply: base.reply ? (enriched.reply ?? base.reply) : undefined,
    commentDiff: base.commentDiff ? (enriched.commentDiff ?? base.commentDiff) : undefined,
    suppressedReason: base.suppressedReason ? (enriched.suppressedReason ?? base.suppressedReason) : undefined,
    // A milestone card without a status move is the read's alone (an attachment burst): it stays a field-change row, not a
    // block that appears after paint. Its text still upgrades from the read.
    milestone: base.milestone
      ? {
          ...base.milestone,
          ...enriched.milestone,
          attachmentsAdded: enriched.attachmentsAdded,
          addedLinks: enriched.milestone?.addedLinks ?? base.milestone.addedLinks,
        }
      : undefined,
  };
}
