/**
 * Shared types and pure reducers for rich Inbox notification content (Confluence + Jira).
 * Keeps noise suppression, AI-run collapsing, inline sweep batching, and Jira net-change
 * logic pure and shared between server enrichment and client rendering.
 */
import type { ConfluenceEditDiff, ConfluencePageOutline, WordSpan } from "./confluence-diff";
import type { InboxItem, InboxNote } from "./inbox-model";

export type StateTone = "ok" | "warn" | "accent" | "bad" | "muted";
export type StateBadge = { label: string; tone: StateTone };

export type ConfluenceCommentReply = {
  id: string;
  author: string;
  body: string;
  createdAt: string;
  mentionsMe: boolean;
  mentionsOthers: string[];
  isBot: boolean;
};

export type ConfluenceInlineThread = {
  id: string;
  selection: string;
  resolutionStatus: "open" | "resolved";
  resolvedAt?: string;
  author: string;
  body: string;
  createdAt: string;
  mentionsMe: boolean;
  mentionsOthers: string[];
  replies: ConfluenceCommentReply[];
};

export type ConfluenceFooterThread = {
  id: string;
  parentAuthor?: string;
  parentBody?: string;
  author: string;
  body: string;
  createdAt: string;
  mentionsMe: boolean;
  mentionsOthers: string[];
  isBot: boolean;
};

export type ConfluenceAiRun = {
  id: string;
  agentName: string;
  runBy: string;
  startedAt: string;
  finishedAt?: string;
  durationSeconds?: number;
  status: "done" | "working" | "blocked";
  prompt?: string;
  summary: string;
  jiraKeys: string[];
  foldedCommentIds: string[];
  versionRange?: { from: number; to: number };
};

export type ConfluenceContext = {
  kind: "confluence";
  available: boolean;
  pageId: string;
  parentId?: string;
  latestVersion?: number;
  pageStatus?: string;
  openInlineCount?: number;
  editDiff?: ConfluenceEditDiff;
  inlineThreads: ConfluenceInlineThread[];
  footerThreads: ConfluenceFooterThread[];
  aiRuns: ConfluenceAiRun[];
  foldedCommentIds: string[];
  outline?: ConfluencePageOutline;
  shareNote?: string;
  mentionsMe: boolean;
  summaryLine?: string;
  stateBadge?: StateBadge;
  actionHint?: string;
  suppressedReason?: string;
};

export type JiraFieldDiff = {
  field: string;
  before: string;
  after: string;
  actor: string;
  at: string;
  netZero?: boolean;
};

export type JiraMilestone = {
  actor: string;
  at: string;
  fromStatus?: string;
  toStatus?: string;
  resolution?: string;
  comment?: string;
  attachmentsAdded: number;
  addedLinks: string[];
  mergedCount: number;
};

export type JiraMentionState = {
  actor: string;
  at: string;
  comment: string;
  repliedByMe: boolean;
  issueSettled: boolean;
};

/** A comment that answers another one (Jira's `parentId`): Linear reads it "replied". The parent's author and text are here
 *  when Jira gives them, so the row and the pane can say what was answered. */
export type JiraReplyState = {
  actor: string;
  /** The parent comment's author, and whether that author is this account. */
  author?: string;
  toYou: boolean;
  /** The parent comment's text, cut to the line the pane shows. */
  comment?: string;
};

export type JiraContext = {
  kind: "jira";
  key: string;
  currentStatus?: string;
  currentStatusCategory?: string;
  resolution?: string;
  assignee?: string;
  priority?: string;
  settled: boolean;
  prs: { number: string; status: string; title?: string; url?: string }[];
  netStatusDelta?: { from: string; to: string };
  fieldDiffs: JiraFieldDiff[];
  attachmentsAdded: number;
  addedChildren: string[];
  milestone?: JiraMilestone;
  mention?: JiraMentionState;
  reply?: JiraReplyState;
  reactionEmoji?: string;
  commentDiff?: { actor: string; at: string; words: WordSpan[] };
  summaryLine?: string;
  stateBadge?: StateBadge;
  actionHint?: string;
  suppressedReason?: string;
  suppressedNoteIds: string[];
  /** The comment this notification is about is no longer in the issue Jira holds (its author deleted it after Jira sent it). */
  commentDeleted: boolean;
};

export type InboxContext = ConfluenceContext | JiraContext;

const AI_AGENT_HEADER_RE = /^((?:Architect|PM|QA|SRE|Dev|Security)\s+Agent)\b/i;
const WORKING_RE = /Status:\s*working on it\b/i;
const DONE_RE = /Status:\s*done\b/i;
const BLOCKED_RE = /Status:\s*blocked\b/i;
const JIRA_KEY_RE = /\b[A-Z][A-Z0-9_]+-\d+\b/g;

/** Detects AI agent comments (`Architect Agent`, `PM Agent`, etc.) and pairs `working on it` → `done` runs. */
export function buildConfluenceAiRuns(notes: readonly InboxNote[]): {
  runs: ConfluenceAiRun[];
  foldedCommentIds: string[];
} {
  const sorted = [...notes].sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
  const runs: ConfluenceAiRun[] = [];
  const folded = new Set<string>();
  const openByKey = new Map<string, ConfluenceAiRun>();

  for (const note of sorted) {
    const text = note.preview.trim();
    if (!text) continue;
    const header = text.match(AI_AGENT_HEADER_RE);
    const isBot = !!header || /^Claude with /i.test(note.message);
    if (!isBot) continue;
    const agentName = header?.[1] ?? "AI Agent";
    const runBy = note.actor?.name ?? "Someone";
    const key = `${agentName.toLowerCase()}::${runBy.toLowerCase()}`;
    const jiraKeys = [...new Set([...text.matchAll(JIRA_KEY_RE)].map((m) => m[0]))].slice(0, 6);

    if (WORKING_RE.test(text)) {
      const run: ConfluenceAiRun = {
        id: note.id,
        agentName,
        runBy,
        startedAt: note.time,
        status: "working",
        summary: text.replace(AI_AGENT_HEADER_RE, "").trim(),
        jiraKeys,
        foldedCommentIds: note.commentId ? [note.commentId] : [],
      };
      openByKey.set(key, run);
      runs.push(run);
      continue;
    }

    if (DONE_RE.test(text) || BLOCKED_RE.test(text)) {
      const existing = openByKey.get(key);
      const finishedMs = Date.parse(note.time);
      const startedMs = existing ? Date.parse(existing.startedAt) : NaN;
      const withinWindow = existing && Number.isFinite(finishedMs) && Number.isFinite(startedMs) && finishedMs - startedMs <= 30 * 60_000;
      const cleanSummary = text
        .replace(AI_AGENT_HEADER_RE, "")
        .replace(/^\s*Status:\s*(?:done|blocked)\.?\s*/i, "")
        .trim();

      if (withinWindow && existing) {
        existing.finishedAt = note.time;
        existing.durationSeconds = Math.max(1, Math.round((finishedMs - startedMs) / 1000));
        existing.status = BLOCKED_RE.test(text) ? "blocked" : "done";
        existing.summary = cleanSummary || existing.summary;
        existing.jiraKeys = [...new Set([...existing.jiraKeys, ...jiraKeys])].slice(0, 6);
        for (const cid of existing.foldedCommentIds) folded.add(cid);
        openByKey.delete(key);
      } else {
        runs.push({
          id: note.id,
          agentName,
          runBy,
          startedAt: note.time,
          finishedAt: note.time,
          status: BLOCKED_RE.test(text) ? "blocked" : "done",
          summary: cleanSummary || text,
          jiraKeys,
          foldedCommentIds: [],
        });
      }
    }
  }

  return { runs: runs.reverse(), foldedCommentIds: [...folded] };
}

/** Extracts display name and AI-agent attribution from Atlassian's `"Claude with X ..."` phrasing. */
export function parseActorAttribution(actorName: string | undefined, message: string): {
  actor: string;
  viaClaude: boolean;
} {
  const m = message.match(/^Claude with ([A-Z][a-zA-Z .'-]+?)\s+(?:updated|commented|created|replied|mentioned)/);
  if (m) return { actor: m[1]!.trim(), viaClaude: true };
  return { actor: actorName ?? "Someone", viaClaude: /^Claude with /i.test(message) };
}

/** Detects third-party self-assignment sentences like `"Sahil Chalke assigned a bug to Sahil Chalke"`. */
export function isThirdPartyAssignment(note: Pick<InboxNote, "message" | "kind">): boolean {
  if (note.kind === "assigned" || note.kind === "unassigned") return false;
  return /\bassigned (?:an?|the) [a-z][a-z -]* to (?!you\b)/i.test(note.message);
}

/** Detects a sibling-page creation burst (2+ Confluence `created` items by same actor within 15 min sharing a common prefix). */
export function findSiblingPageBundles(items: readonly InboxItem[]): Map<string, InboxItem[]> {
  const created = items.filter((i) => !i.key && i.kind === "created");
  const bundles = new Map<string, InboxItem[]>();
  const used = new Set<string>();

  const prefixOf = (title: string) => {
    const colon = title.indexOf(":");
    if (colon >= 3 && colon <= 40) return title.slice(0, colon).trim().toLowerCase();
    const dash = title.indexOf(" — ");
    if (dash >= 3 && dash <= 40) return title.slice(0, dash).trim().toLowerCase();
    return "";
  };

  for (let i = 0; i < created.length; i++) {
    const lead = created[i]!;
    if (used.has(lead.id)) continue;
    const prefix = prefixOf(lead.title);
    if (!prefix) continue;
    const leadMs = Date.parse(lead.time);
    const group = [lead];
    for (let j = i + 1; j < created.length; j++) {
      const other = created[j]!;
      if (used.has(other.id)) continue;
      if ((other.actor?.name ?? "") !== (lead.actor?.name ?? "")) continue;
      if (prefixOf(other.title) !== prefix) continue;
      const diff = Math.abs(leadMs - Date.parse(other.time));
      if (Number.isFinite(diff) && diff <= 20 * 60_000) {
        group.push(other);
      }
    }
    if (group.length >= 2) {
      for (const g of group) used.add(g.id);
      bundles.set(lead.id, group);
    }
  }
  return bundles;
}
