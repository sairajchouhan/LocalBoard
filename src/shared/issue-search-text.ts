import type { Issue } from "./issue-model";

export type SearchText = [description: string, commentText: string];
export type SearchTextEntries = Record<string, SearchText>;
export type SearchTextLookup = ReadonlyMap<string, SearchText>;

export const issueDescription = (issue: Issue, lookup?: SearchTextLookup) =>
  issue.description ?? lookup?.get(issue.key)?.[0] ?? "";
export const issueCommentText = (issue: Issue, lookup?: SearchTextLookup) =>
  issue.commentText ?? lookup?.get(issue.key)?.[1] ?? "";
