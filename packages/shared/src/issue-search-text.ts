import type { Issue } from "./issue-model";

export type SearchText = [description: string, commentText: string];
export type SearchTextEntries = Record<string, SearchText>;
export type SearchTextLookup = ReadonlyMap<string, SearchText>;

export const issueDescription = (issue: Issue, lookup?: SearchTextLookup) =>
  issue.description ?? lookup?.get(issue.key)?.[0] ?? "";
export const issueCommentText = (issue: Issue, lookup?: SearchTextLookup) =>
  issue.commentText ?? lookup?.get(issue.key)?.[1] ?? "";

type IndexedText = {
  title: string;
  heading: string;
  description: string;
  comments: string;
  fullText?: string;
};
let searchIndex = new WeakMap<Issue, IndexedText>();

/** Drops cached lowercased search strings once search surfaces close so large workspaces don't retain a duplicate copy. */
export function clearSearchIndex() {
  searchIndex = new WeakMap();
}

/** The issue store replaces changed records. Unchanged records share their search text across queries and board views. */
export function indexedIssueText(issue: Issue, lookup?: SearchTextLookup): IndexedText {
  if (lookup) return normalizeIssueText(issue, lookup);
  const cached = searchIndex.get(issue);
  if (cached) return cached;
  const text = normalizeIssueText(issue);
  searchIndex.set(issue, text);
  return text;
}

function normalizeIssueText(issue: Issue, lookup?: SearchTextLookup): IndexedText {
  const title = issue.summary.toLowerCase();
  return {
    title,
    heading: `${issue.key.toLowerCase()} ${title}`,
    description: issueDescription(issue, lookup),
    comments: issueCommentText(issue, lookup),
  };
}

export function includesIssueField(text: IndexedText, query: string) {
  if (!query.includes("\n")) return searchableIssueText(text).includes(query);
  return text.heading.includes(query) ||
    text.description.toLowerCase().includes(query) ||
    text.comments.toLowerCase().includes(query);
}

/** Lowercase the full record on demand, preserving field separators for phrases that span fields. */
export function searchableIssueText(text: IndexedText) {
  return (text.fullText ??= `${text.heading}\n${text.description}\n${text.comments}`.toLowerCase());
}
