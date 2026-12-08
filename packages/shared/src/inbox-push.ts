/** Desktop notifications for new inbox rows: Linear's Settings › Notifications › Push notifications › Desktop, over our
 *  notification kinds. Pure; the browser side is features/inbox/desktop-notifications.tsx. */
import { describe, type InboxItem, type InboxKind, type InboxNote, type Local } from "./inbox-model";

/** Linear's notification categories (startup-entry `D`, `qie` labels, `_d` descriptions, 2026-11-14) that Jira's bell can
 *  fill, in Linear's order. Document changes, updates, loops, apps and billing have no Jira notification; reminders are this app's own. */
export const PUSH_CATEGORIES = [
  ["assignments", "Assignments", "Assignments, unassignments, and membership changes"],
  ["statusChanges", "Status changes", "Changes to the status, priority, and blocking relationships of issues"],
  ["commentsAndReplies", "Comments and replies", "Comments, replies, and thread resolutions"],
  ["mentions", "Mentions", "Mentions in comments or content"],
  ["reactions", "Reactions", "Emoji reactions to your content"],
  ["subscriptions", "Subscriptions", "Issues, epics, initiatives, spaces, and views you're subscribed to"],
  ["reminders", "Reminders and deadlines", "Reminders, due dates, and SLA updates"],
] as const;
export type PushCategory = (typeof PUSH_CATEGORIES)[number][0];

/** Each Jira kind's Linear category: each notification type's `getNotificationCategory()` (`New comment` →
 *  commentsAndReplies, `Mentioned in comment` → mentions, `New issue` → subscriptions, `Status updated` → statusChanges). */
export const PUSH_CATEGORY: Record<InboxKind, PushCategory> = {
  assigned: "assignments",
  unassigned: "assignments",
  mentioned: "mentions",
  comment: "commentsAndReplies",
  reaction: "reactions",
  status: "statusChanges",
  created: "subscriptions",
  updated: "subscriptions",
  reminder: "reminders",
};

export type PushSettings = {
  /** Linear's "Enable desktop notifications": off until turned on (`Zie`: desktop defaults to false). */
  enabled: boolean;
  /** Linear's "Only deliver priority notifications", which applies only while the priority inbox is on. */
  onlyPriority: boolean;
  /** A category's choice once made; unset ones follow `pushCategoryDefault`. */
  categories: Partial<Record<PushCategory, boolean>>;
};
export const DEFAULT_PUSH: PushSettings = { enabled: false, onlyPriority: false, categories: {} };
const PUSH_CATEGORY_KEYS = new Set<string>(PUSH_CATEGORIES.map(([key]) => key));
/** Parses stored desktop notification settings, dropping unknown keys or categories. */
export function parsePushSettings(raw: unknown): PushSettings {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    return { enabled: false, onlyPriority: false, categories: {} };
  const v = raw as Record<string, unknown>;
  const categories: Partial<Record<PushCategory, boolean>> = {};
  if (v.categories && typeof v.categories === "object" && !Array.isArray(v.categories)) {
    for (const [k, val] of Object.entries(v.categories as Record<string, unknown>)) {
      if (PUSH_CATEGORY_KEYS.has(k) && typeof val === "boolean") categories[k as PushCategory] = val;
    }
  }
  return {
    enabled: v.enabled === true,
    onlyPriority: v.onlyPriority === true,
    categories,
  };
}

/** Linear's defaults per category for the desktop channel (`Xie`): all on but reactions. */
export const pushCategoryDefault = (category: PushCategory) => category !== "reactions";
export const pushCategoryOn = (settings: PushSettings, category: PushCategory) =>
  settings.categories[category] ?? pushCategoryDefault(category);

export type Push = { item: InboxItem; note: Pick<InboxNote, "id" | "kind" | "actor" | "message" | "preview" | "status" | "commentId"> & Partial<Pick<InboxNote, "link">> };
type Context = {
  settings: PushSettings;
  /** Notifications this tab already knew: the first feed it fetched, and every one since. */
  known: ReadonlySet<string>;
  local: Record<string, Local>;
  priorityInbox: boolean;
  /** The signed-in account's display name: your own actions never notify you. */
  me: string;
  now: number;
};

function needsAttention(note: Push["note"]): boolean {
  return note.kind === "mentioned" || note.kind === "assigned" ||
    /\b(?:replied to (?:you|your (?:comment|thread))|shared .+ with you|requested your (?:access|approval)|SLA (?:breached|breach))\b/i.test(note.message);
}

/**
 * The notifications to push from a fresh feed: each one this tab hasn't seen before that is still unread (in Jira and
 * here), isn't hidden here (deleted or snoozed), isn't yours, and whose category is on. "Only deliver priority
 * notifications" keeps Jira's Direct rows while the priority inbox is on, as Linear's applies only then. A reminder is
 * pushed when it is delivered (`pushReminder`), never from a feed.
 */
export function newPushes(items: InboxItem[], ctx: Context): Push[] {
  const { settings, known, local, now } = ctx;
  if (!settings.enabled) return [];
  return items.flatMap((item) => {
    const own = local[item.head];
    if (item.kind === "reminder" || !item.unread || own?.read || own?.deleted || (own?.snoozed ?? 0) > now) return [];
    if (settings.onlyPriority && ctx.priorityInbox && item.category !== "direct") return [];
    const notes: Push["note"][] = item.group?.notes.length
      ? item.group.notes.filter((n) => n.unread)
      : [{ ...item, id: item.head }];
    return notes
      .filter(
        (n) =>
          !known.has(n.id) &&
          !!n.actor?.name &&
          n.actor.name !== ctx.me &&
          pushCategoryOn(settings, PUSH_CATEGORY[n.kind]) &&
          (settings.categories[PUSH_CATEGORY[n.kind]] === true || needsAttention(n)),
      )
      .map((note) => ({ item, note }));
  });
}

/** Every notification id a feed holds, the rows' heads and their loaded group notifications. */
export const noteIds = (items: InboxItem[]) =>
  items.flatMap((item) => [item.head, ...(item.group?.notes.map((n) => n.id) ?? [])]);

/** The query parameter a clicked notification's exact target travels in when no window shows its profile. The
 *  notification worker writes it into the Inbox URL itself, so the hand-off survives the worker sleeping or restarting,
 *  and each click carries its own target instead of overwriting a shared one. */
export const PUSH_TARGET_PARAM = "push";

/** The smallest exact target a click needs: the issue and its comment/page anchor, plus the row to select while that
 *  issue is not mirrored. Deliberately not the notification's text, so the URL stays short and carries no extra copy. */
export type PushTarget = Pick<InboxItem, "id" | "key"> &
  Partial<Pick<InboxItem, "head" | "document" | "commentId" | "unread">>;

export const pushTargetOf = (
  item: Pick<InboxItem, "id" | "key" | "head" | "document" | "commentId" | "unread">,
): PushTarget => ({
  id: item.id,
  key: item.key,
  ...(item.head ? { head: item.head } : {}),
  ...(item.document ? { document: item.document } : {}),
  ...(item.commentId ? { commentId: item.commentId } : {}),
  ...(item.unread ? { unread: true } : {}),
});

/** Reads a URL-carried push target, refusing anything without the row id and issue key `openPush` needs. */
export function parsePushTarget(raw: unknown): PushTarget | undefined {
  if (typeof raw !== "string" || !raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
    const v = parsed as Record<string, unknown>;
    if (typeof v.id !== "string" || !v.id || typeof v.key !== "string") return undefined;
    return {
      id: v.id,
      key: v.key,
      ...(typeof v.head === "string" && v.head ? { head: v.head } : {}),
      ...(typeof v.document === "string" && v.document ? { document: v.document } : {}),
      ...(typeof v.commentId === "string" && v.commentId ? { commentId: v.commentId } : {}),
      ...(v.unread === true ? { unread: true } : {}),
    };
  } catch {
    return undefined;
  }
}

/** The desktop notification: the issue as its title, Linear's sentence as its body. */
export const pushContent = ({ item, note }: Push) => ({
  title: [item.key, item.title].filter(Boolean).join(" "),
  body: describe(note),
});
