import type { IssueSearchQuery, SearchFilter } from "./issue-search-query";

export const LOCAL_SEARCH_MIN_ISSUES = 5_000;
export type LocalSearchRequest = IssueSearchQuery & { revision: number };
export type LocalSearchResult = { revision: number; keys: string[] };

// Status names depend on board catalogs; epics need cross-row hierarchy lookup.
export const supportsLocalSearch = (query: IssueSearchQuery) =>
  query.filters.every(({ field }) => field !== "status" && field !== "epic");

export function canSearchMirror(size: number, revision: number, total: number, booting: boolean, edited: boolean, filters: SearchFilter[]) {
  return size >= LOCAL_SEARCH_MIN_ISSUES && revision > 0 && size === total && !booting && !edited &&
    supportsLocalSearch({ q: "", ordering: "relevance", filters });
}

