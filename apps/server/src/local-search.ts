import { issueMatcher, matchesSearchFilters } from "@localboard/shared/issue-search";
import { supportsLocalSearch, type LocalSearchRequest, type LocalSearchResult } from "@localboard/shared/local-search";
import type { IssueStore } from "./issue-store";
import type { Issue } from "@localboard/shared/issue-model";

export async function localSearch(
  store: IssueStore,
  boards: readonly number[],
  query: LocalSearchRequest,
  signal: AbortSignal,
  yieldBatch = () => new Promise<void>((resolve) => setImmediate(resolve)),
): Promise<LocalSearchResult | null> {
  if (!supportsLocalSearch(query)) return null;
  const current = () => !signal.aborted && store.revision().revision === query.revision;
  const matcher = issueMatcher(query.q, query.ordering);
  const membership = query.filters.some(({ field }) => field === "board");
  let after = "";
  while (current()) {
    const rows = store.searchBatch(boards, after, 128, membership);
    for (const row of rows) {
      // Status and epic filters stay in the client. The other searchable fields all live in the slim record.
      const entry: Issue = JSON.parse(row.slim);
      entry.description = row.description;
      entry.commentText = row.commentText;
      if (membership) entry.boards = row.held?.split(",").map(Number) ?? [];
      if (!query.filters.length || matchesSearchFilters(entry, query.filters, () => undefined, () => undefined)) matcher.add(entry);
    }
    if (rows.length < 128) {
      if (!current() || matcher.hasTies()) return null;
      return { revision: query.revision, keys: matcher.results().map(({ key }) => key) };
    }
    after = rows[rows.length - 1]!.key;
    await yieldBatch();
  }
  return null;
}
