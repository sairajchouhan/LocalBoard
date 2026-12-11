import type { AdfDocument } from "./document";
import type { IssueResource } from "./issue-resource";
import type { Relation } from "./relations";
import type { PullRequest } from "./pull-requests";

export const activityFields = [
  "status",
  "priority",
  "assignee",
  "labels",
  "due",
  "parent",
  "type",
] as const;
/** Fields only Jira's history carries (BJ-13): Linear ones this app doesn't edit, and Jira-only ones ("field" is any other). */
export const historyFields = [
  "title",
  "description",
  "estimate",
  "cycle",
  "project",
  "epic",
  "milestone",
  "team",
  "component",
  "resolution",
  "flag",
  "attachment",
  "weblink",
  "field",
] as const;
export type ActivityField =
  | (typeof activityFields)[number]
  | "relation"
  | (typeof historyFields)[number];

export type CommentState = {
  resolved?: boolean;
  subscribed?: boolean;
  reactions?: string[];
  body?: AdfDocument;
  updated?: string;
  deleted?: boolean;
};
export type ImageCrop = { x: number; y: number; width: number; height: number };
export type ImageComment = { id: string; text: string; author: string; at: string };
/** `src` keeps a non-local image's source so its comments still show it after the image leaves the document, as in Linear. */
export type MediaEdit = { crop?: ImageCrop; comments?: ImageComment[]; src?: string };
/** Who made a change: a person, or an app (Jira Automation) whose name and avatar Jira gives. */
export type Actor = { id: string; name: string; avatar?: string; app?: boolean };
/** `at` is the group's time; `updated` is when the group was last edited. */
export type PropertyActivity = {
  id: string;
  field: ActivityField;
  before: unknown;
  after: unknown;
  actor: Actor;
  at: string;
  updated?: string;
  /** When this edit set its value. A later description edit moves the open group's `at` (where the row sits), never
   *  this, so Jira's changelog entry for the edit is still matched to it (#3). Absent on events from older builds. */
  made?: string;
};

export type User = { id: string; name: string; avatar?: string };
/** Where Jira ranks a card: right after or right before another card on its board (`rank after <key>` / `rank before <key>`). */
export type RankAnchor = { after: string } | { before: string };
export type Issue = {
  key: string;
  /** Every configured board that holds the issue, in the sidebar's order; none for an issue only linked from one. Ask
   *  `onBoard` / `boardFor` (board-membership.ts), never index it. */
  boards: number[];
  summary: string;
  status: string;
  /** Jira's own name and category for `status`, as it sent them: what a board that doesn't know the status (a child in another
   *  project, kept on no configured board) shows. Read it through `issueStatus` (board-catalog.ts). */
  jiraStatus?: Status;
  type?: string;
  typeIcon?: string;
  priority?: string;
  assignee: User | null;
  labels: string[];
  parent?: string;
  /** Jira's hierarchy level of this issue's type (Initiative 2, Epic 1, Task 0, Sub-task -1); absent on fixture and local issues. */
  level?: number;
  /** Jira's hierarchy level of the parent's type, so an epic parent the mirror doesn't hold is still known (shared/epics.ts). */
  parentLevel?: number;
  rank?: string;
  /** The card a drop ranked this one beside, as Jira's rank op names it, until Jira answers that write (jira-ops `opsFor`).
   *  Set with the drop's `rank`; the rank alone can't tell which neighbour the card was dropped by (shared/board-rank.ts). */
  rankAnchor?: RankAnchor;
  comments: number;
  updated: string;
  resolved: string | null;
  created?: string;
  creator?: User | null;
  due?: string | null;
  project?: { key: string; name: string } | null;
  description?: string;
  /** Every comment's text, for search (BJ-27). */
  commentText?: string;
  links?: string[];
  /** Jira's explicit web links (`/remotelink`), distinct from URLs merely mentioned in the description (`links`). */
  remoteLinks?: string[];
  /** Jira's title for a web link in `links`, by URL, where it has one beyond the URL. */
  linkTitles?: Record<string, string>;
  resources?: IssueResource[];
  commentStates?: Record<string, CommentState>;
  reminder?: { at: string; delivered?: boolean } | null;
  activity?: PropertyActivity[];
  relations?: Relation[];
  milestones?: { id: string; name: string }[];
  prCount?: number;
  /** The state Jira's Development field summarises the PRs by (one PR's own state). */
  prStatus?: PullRequest["status"];
  /** The one pull request's number ("#12") while `prCount` is 1, so the badge draws it on first paint (Linear's `prNumber`). */
  prNumber?: string;
  statusSince?: string;
  started?: string;
  watchers?: User[];
  watchersComplete?: boolean;
  /** Whether this Jira user watches the issue, from the mirror list; `watchers` wins once loaded (R2-issue-fields-D9). */
  watching?: boolean;
  estimate?: number;
  estimatesByField?: Record<string, number>;
  sprintIds?: number[];
  attachments?: {
    id: string;
    name: string;
    url: string;
    type: string;
    size: number;
    missing?: boolean;
    mediaId?: string;
  }[];
  reactions?: string[];
  mediaEdits?: Record<string, MediaEdit>;
  descriptionHistory?: { text: string; document?: AdfDocument; at: string }[];
};
export const ISSUE_FIELDS = [
  "key",
  "boards",
  "summary",
  "status",
  "jiraStatus",
  "type",
  "typeIcon",
  "priority",
  "assignee",
  "labels",
  "parent",
  "level",
  "parentLevel",
  "rank",
  "rankAnchor",
  "comments",
  "updated",
  "resolved",
  "created",
  "creator",
  "due",
  "project",
  "description",
  "commentText",
  "links",
  "remoteLinks",
  "linkTitles",
  "resources",
  "commentStates",
  "reminder",
  "activity",
  "relations",
  "milestones",
  "prCount",
  "prStatus",
  "prNumber",
  "statusSince",
  "started",
  "watchers",
  "watchersComplete",
  "watching",
  "estimate",
  "estimatesByField",
  "sprintIds",
  "attachments",
  "reactions",
  "mediaEdits",
  "descriptionHistory",
] as const satisfies readonly (keyof Issue)[];
export type IssueField = keyof Issue;
const ISSUE_FIELD_SET = new Set<string>(ISSUE_FIELDS);
export const isIssueField = (name: string): name is IssueField => ISSUE_FIELD_SET.has(name);
export const getIssueField = <K extends IssueField>(issue: Issue, field: K): Issue[K] => issue[field];
export function setIssueField<K extends IssueField>(
  target: Partial<Issue>,
  field: K,
  value: Issue[K],
): void {
  target[field] = value;
}
export function copyIssueField<K extends IssueField>(
  target: Partial<Issue>,
  source: Partial<Issue>,
  field: K,
): void {
  target[field] = source[field];
}
export function pickIssueFields(source: Partial<Issue>, fields: Iterable<IssueField>): Partial<Issue> {
  const out: Partial<Issue> = {};
  for (const field of fields) copyIssueField(out, source, field);
  return out;
}

/**
 * The issue fields the mirror projects onto every issue it sends: server issue-projection.ts `slim` (which must name each one,
 * no more and no fewer) and the one pull request's number (mirror.ts `slimOf`). A row is the whole projection and JSON drops a
 * field whose value is undefined, so one of these missing from a property poll's row is gone in Jira, not unsent (BJ-394).
 * Enrichment's fields (status dates, watchers, web link titles) are left out: they are absent while enrichment reruns.
 */
export const MIRRORED_ISSUE_FIELDS = [
  "key",
  "summary",
  "status",
  "jiraStatus",
  "type",
  "typeIcon",
  "priority",
  "assignee",
  "labels",
  "attachments",
  "parent",
  "level",
  "parentLevel",
  "rank",
  "comments",
  "updated",
  "resolved",
  "created",
  "creator",
  "due",
  "watching",
  "project",
  "description",
  "commentText",
  "milestones",
  "prCount",
  "prStatus",
  "prNumber",
  "estimate",
  "estimatesByField",
  "sprintIds",
  "links",
  "relations",
] as const;
/** The fields `slim` projects from Jira's record: every mirrored one but the pull request number mirror.ts adds. */
export type SlimField = Exclude<(typeof MIRRORED_ISSUE_FIELDS)[number], "prNumber">;
export type Status = { id: string; name: string; category: string };
export type Column = { name: string; statuses: Status[] };
export type Sprint = {
  id: number;
  originBoardId: number;
  name: string;
  state: "future" | "active" | "closed";
  goal?: string;
  startDate?: string;
  endDate?: string;
  completeDate?: string;
};
export type Board = {
  id: number;
  name: string;
  columns: Column[];
  /** Added in the app, so the sidebar can remove it (BJ-24). */
  removable?: boolean;
  sprints?: Sprint[];
  estimation?: { fieldId: string; name: string };
  /** The Jira project the board is located in (its configuration's `location`), so an empty board can still create. */
  project?: { key: string; name: string } | null;
};
export type JiraAccount = {
  accountId?: string;
  displayName?: string;
  avatarUrls?: Record<string, string | undefined>;
};
export type JiraAttachment = {
  id: string | number;
  filename?: string;
  mimeType?: string;
  size?: number;
  mediaId?: string;
  [key: string]: unknown;
};
export type IssueComment = {
  id: string;
  parentId?: string;
  orphanedFrom?: string;
  body: AdfDocument;
  created: string;
  updated?: string;
  author?: { accountId: string; displayName: string; avatarUrls?: Record<string, string | undefined> };
};
export type FullDescription = AdfDocument | string | null;
export type FullCommentPage = {
  comments?: IssueComment[];
  total?: number;
  [key: string]: unknown;
};
/** Stable subset of Jira's `/rest/api/3/issue/:key` fields that the app reads, edits, or persists. */
export type FullKnownFields = {
  description?: FullDescription;
  comment?: FullCommentPage;
  attachment?: JiraAttachment[];
  created?: string;
  updated?: string;
  creator?: JiraAccount | null;
  reporter?: JiraAccount | null;
};
export type FullFields = FullKnownFields & { [key: string]: unknown };
export const FULL_EDITABLE_FIELDS = ["description", "comment"] as const satisfies readonly (keyof FullKnownFields)[];
export type FullEditableField = (typeof FULL_EDITABLE_FIELDS)[number];
const FULL_EDITABLE_FIELD_SET = new Set<string>(FULL_EDITABLE_FIELDS);
export const isFullEditableField = (name: string): name is FullEditableField => FULL_EDITABLE_FIELD_SET.has(name);
export function copyFullField<K extends FullEditableField>(
  target: FullFields,
  source: FullFields,
  field: K,
): void {
  target[field] = source[field];
}
export function pickFullFields(
  source: FullFields,
  fields: Iterable<FullEditableField>,
): Partial<Pick<FullFields, FullEditableField>> {
  const out: Partial<Pick<FullFields, FullEditableField>> = {};
  for (const field of fields) copyFullField(out, source, field);
  return out;
}
export type Full = {
  key: string;
  fields: FullFields;
  /** Jira remote links, read with the full record. */ remotelinks?: {
    url: string;
    title: string;
  }[];
  /** Jira's description the unsent local one started from, kept so a replay after reload can still refuse to overwrite a newer Jira text (R2-D2). */
  descriptionBase?: FullDescription;
  /** A description Jira refused (someone else's newer text, or invalid content), with Jira's reason; kept until the person picks a version or edits again. */
  descriptionRejected?: FullDescription;
  descriptionError?: string;
};
export type IssueDraft = Partial<
  Pick<
    Issue,
    | "status"
    | "assignee"
    | "priority"
    | "labels"
    | "project"
    | "milestones"
    | "sprintIds"
    | "estimate"
    | "due"
    | "parent"
    | "type"
    | "rank"
    | "attachments"
    | "resources"
  >
> & {
  /** The board the new issue is made on. */
  board?: number;
  description?: string;
  descriptionDoc?: AdfDocument;
  /** Make a copy: the composer starts with this title and saves with "Save copy". */
  title?: string;
  copy?: boolean;
  subIssues?: string[];
  /** Linear "Create related": link the new issue to this one in the same undo step. */ related?: {
    key: string;
    kind: "related" | "blocked" | "blocking" | "parent";
  };
  /** Names one submit of a composer: a second call with it (a double click before React re-renders) creates nothing. */
  submission?: string;
  /** "Create issue from selection" (BJ-69): the editor waiting to swap its selected text for a reference to the new issue. */
  fromSelection?: string;
  /** People the view's assignee filter names when it names several: the assignee picker lists them under Suggested
   *  (Linear's `filterOverrides.assignee.secondary`). Never saved to the issue. */
  suggestedAssignees?: User[];
  /** Epics the view's project filter names: the composer's project picker lists them first (Linear's
   *  `filterOverrides.project.secondary`). Never saved to the issue. */
  suggestedEpics?: string[];
};
/** A Jira fix version (Linear's milestone) as its project lists it: dates are Jira's `YYYY-MM-DD`. */
export type JiraVersion = {
  id: string;
  name: string;
  description?: string;
  startDate?: string;
  releaseDate?: string;
  released?: boolean;
  archived?: boolean;
};
export type JiraOptions = {
  priorities: { id: string; name: string }[];
  users: User[];
  labels: string[];
  versions: Record<string, JiraVersion[]>;
  types?: Record<string, { name: string; hierarchyLevel: number }[]>;
};
