import type { Issue } from "./issue-model";

export type SearchText = [description: string, commentText: string];
export type SearchTextEntries = Record<string, SearchText>;
export type SearchTextLookup = ReadonlyMap<string, SearchText>;

// The boot rows omit this text. The browser fills the fallback once, separately from its issue store.
let text = new Map<string, SearchText>();

export function setSearchText(entries: Iterable<[string, SearchText]>) {
  text = new Map(entries);
}

export const searchTextSnapshot = (): SearchTextLookup => text;
export const issueDescription = (issue: Issue, lookup: SearchTextLookup = text) =>
  issue.description ?? lookup.get(issue.key)?.[0] ?? "";
export const issueCommentText = (issue: Issue, lookup: SearchTextLookup = text) =>
  issue.commentText ?? lookup.get(issue.key)?.[1] ?? "";

export function deleteSearchText(key: string) {
  text.delete(key);
}
