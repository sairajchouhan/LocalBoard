import type { Issue, Status, User } from "@localboard/shared/issue-model";

const MAX_POOL = 512;
const EMPTY_STRINGS: string[] = [];
const EMPTY_NUMBERS: number[] = [];
const EMPTY_USERS: User[] = [];

const userPool = new Map<string, User>();
const projectPool = new Map<string, { key: string; name: string }>();
const statusPool = new Map<string, Status>();
const boardsPool = new Map<string, number[]>();
const labelsPool = new Map<string, string[]>();
const watchersPool = new Map<string, User[]>();

function intern<T>(pool: Map<string, T>, key: string, value: T): T {
  const existing = pool.get(key);
  if (existing !== undefined) return existing;
  if (pool.size < MAX_POOL) pool.set(key, value);
  return value;
}

function internUser(user: User): User {
  const key = `${user.id}\0${user.name}\0${user.avatar ?? ""}`;
  return intern(userPool, key, user);
}

function internBoards(boards: number[]): number[] {
  if (!boards.length) return EMPTY_NUMBERS;
  return intern(boardsPool, boards.join(","), boards);
}

function internLabels(labels: string[]): string[] {
  if (!labels.length) return EMPTY_STRINGS;
  if (labels.length > 4) return labels;
  return intern(labelsPool, labels.join("\0"), labels);
}

function internWatchers(watchers: User[]): User[] {
  if (!watchers.length) return EMPTY_USERS;
  const interned = watchers.map(internUser);
  if (interned.length > 3) return interned;
  const key = interned.map((u) => `${u.id}\0${u.name}\0${u.avatar ?? ""}`).join("\x01");
  return intern(watchersPool, key, interned);
}

/**
 * Deduplicates repeated immutable sub-objects (`User`, `Project`, `jiraStatus`, `boards`, `labels`, `watchers`) and strips
 * redundant empty optional containers on an incoming server `Issue` so 3,000+ mirrored cards share references instead of
 * allocating tens of thousands of identical objects and arrays.
 */
export function internIssue(issue: Issue): Issue {
  if (Array.isArray(issue.boards)) issue.boards = internBoards(issue.boards);
  if (Array.isArray(issue.labels)) issue.labels = internLabels(issue.labels);
  if (issue.assignee) issue.assignee = internUser(issue.assignee);
  if (issue.creator) issue.creator = internUser(issue.creator);
  if (issue.project) {
    const p = issue.project;
    issue.project = intern(projectPool, `${p.key}\0${p.name}`, p);
  }
  if (issue.jiraStatus) {
    const s = issue.jiraStatus;
    issue.jiraStatus = intern(statusPool, `${s.id}\0${s.name}\0${s.category}`, s);
  }
  if (Array.isArray(issue.watchers)) issue.watchers = internWatchers(issue.watchers);
  if (Array.isArray(issue.links) && !issue.links.length) issue.links = EMPTY_STRINGS;
  if (Array.isArray(issue.remoteLinks) && !issue.remoteLinks.length) issue.remoteLinks = EMPTY_STRINGS;
  if (Array.isArray(issue.attachments) && !issue.attachments.length) delete issue.attachments;
  if (Array.isArray(issue.milestones) && !issue.milestones.length) delete issue.milestones;
  if (Array.isArray(issue.relations) && !issue.relations.length) delete issue.relations;
  if (issue.linkTitles && !Object.keys(issue.linkTitles).length) delete issue.linkTitles;
  if (issue.watching === false) delete issue.watching;
  if (issue.due === null) delete issue.due;
  return issue;
}
