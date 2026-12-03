import type { Issue } from "./issue-model";

export type SearchText = [description: string, commentText: string];
export type SearchTextEntries = Record<string, SearchText>;
export type SearchTextLookup = ReadonlyMap<string, SearchText>;

export const issueDescription = (issue: Issue, lookup?: SearchTextLookup) =>
  issue.description ?? lookup?.get(issue.key)?.[0] ?? "";
export const issueCommentText = (issue: Issue, lookup?: SearchTextLookup) =>
  issue.commentText ?? lookup?.get(issue.key)?.[1] ?? "";

type IndexedText = { title: string; text: string; headingEnd: number; descriptionEnd: number };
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
  const heading = `${issue.key.toLowerCase()} ${title}`;
  const description = issueDescription(issue, lookup).toLowerCase();
  return {
    title,
    text: [heading, description, issueCommentText(issue, lookup).toLowerCase()].join("\n"),
    headingEnd: heading.length,
    descriptionEnd: heading.length + 1 + description.length,
  };
}

/** Find in view searches for one substring within a field. The palette also allows phrases spanning fields. */
export function includesIssueField({ text, headingEnd, descriptionEnd }: IndexedText, query: string) {
  if (!query.includes("\n")) return text.includes(query);
  return text.slice(0, headingEnd).includes(query) ||
    text.slice(headingEnd + 1, descriptionEnd).includes(query) ||
    text.slice(descriptionEnd + 1).includes(query);
}
