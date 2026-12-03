import { adfToText } from "@/client/state/document-text";
import { type Issue } from "@/shared/issue-model";
import { matchRank } from "@/shared/search-rank";
import type { IssueResource } from "@/shared/issue-resource";
import { issueCommentText, issueDescription, type SearchTextLookup } from "@/shared/issue-search-text";

import { valuesFor } from "@/shared/view-model";
import { epicOf, type IssueLookup } from "@/shared/epics";
import { parseQuery, shorthandKey, type SearchFilter, type SearchOrdering } from "@/shared/issue-search-query";

export { parseQuery, shorthandKey, SEARCH_ORDERINGS } from "@/shared/issue-search-query";
export type { SearchFilter, SearchOrdering } from "@/shared/issue-search-query";

/** BJ-62: `@name` refines search to issues assigned to someone whose name (any word of it) or id starts with it.
 *  The same prefixes work for account IDs and display names. */
const assignedTo = (i: Issue, person: string) =>
  !!i.assignee &&
  (i.assignee.id.toLowerCase().startsWith(person) ||
    i.assignee.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(person)));

/** Issues whose key, title, description or comments hold every typed word and quoted phrase: the key the query names
 *  first, then title matches, then the most recently updated (top 50). */
const haystack = (i: Issue, lookup?: SearchTextLookup) =>
  `${i.key} ${i.summary}\n${issueDescription(i, lookup)}\n${issueCommentText(i, lookup)}`.toLowerCase();

export function matchIssues(issues: Map<string, Issue>, q: string, ordering: SearchOrdering = "relevance", lookup?: SearchTextLookup): Issue[] {
  const { phrases, words, people } = parseQuery(q);
  const terms = [...phrases, ...words];
  const exact = shorthandKey(q) ?? q.trim().toUpperCase();
  const rank = (i: Issue) => {
    if (ordering !== "relevance") return 0;
    const title = matchRank(i.summary, terms.join(" "));
    return i.key === exact ? -1 : title < 0 ? 6 : title;
  };
  const date = (i: Issue) => (ordering === "createdAt" ? (i.created ?? "") : i.updated);
  return [...issues.values()]
    .filter((i) => {
      if (i.key === exact) return true;
      if (!people.every((p) => assignedTo(i, p))) return false;
      const text = terms.length ? haystack(i, lookup) : "";
      return terms.every((term) => text.includes(term));
    })
    .map((i) => [rank(i), i] as const)
    .sort(([ra, a], [rb, b]) => ra - rb || (date(a) < date(b) ? 1 : -1))
    .slice(0, 50)
    .map(([, i]) => i);
}

export type DocumentMatch = { issue: Issue; resource: IssueResource };
/** Documents whose title or body holds every typed word and quoted phrase (every document for an empty query): title
 *  matches first, then the most recently updated (top 50). */
export function matchDocuments(issues: Map<string, Issue>, q: string): DocumentMatch[] {
  const { phrases, words } = parseQuery(q);
  const terms = [...phrases, ...words];
  return [...issues.values()]
    .flatMap((issue) => (issue.resources ?? []).filter((r) => r.kind === "document").map((resource) => ({ issue, resource })))
    .filter(({ resource }) => {
      const text = `${resource.title}\n${adfToText(resource.body)}`.toLowerCase();
      return terms.every((t) => text.includes(t));
    })
    .map((m) => [matchRank(m.resource.title, terms.join(" ")), m] as const)
    .map(([rank, m]) => [rank < 0 ? 6 : rank, m] as const)
    .sort(([ra, a], [rb, b]) => ra - rb || (a.resource.updated < b.resource.updated ? 1 : -1))
    .slice(0, 50)
    .map(([, m]) => m);
}

/** A pick in a filter's value menu: toggles `value`, keeping the filter's place and operator; its last value drops the filter. */
export function toggleSearchValue(filters: SearchFilter[], field: SearchFilter["field"], value: string): SearchFilter[] {
  const own = filters.find((f) => f.field === field);
  if (!own) return [...filters, { field, values: [value] }];
  const values = own.values.includes(value) ? own.values.filter((v) => v !== value) : [...own.values, value];
  return values.length
    ? filters.map((f) => (f === own ? { ...own, values } : f))
    : filters.filter((f) => f !== own);
}
export function matchesSearchFilters(
  issue: Issue,
  filters: SearchFilter[],
  statusName: (issue: Issue) => string | undefined,
  lookup: IssueLookup,
) {
  return filters.every(({ field, values, op }) => {
    const actual = (() => {
      switch (field) {
        case "board": return issue.boards.map(String);
        case "status": return [statusName(issue) ?? ""];
        case "epic": return [epicOf(issue, lookup) ?? ""];
        default: return valuesFor(issue, field, []);
      }
    })();
    return actual.some((value) => values.includes(value)) !== (op === "isNot");
  });
}

export function distinctJiraHits<T extends Pick<Issue, "key">>(hits: T[], localKeys: Iterable<string>): T[] {
  const seen = new Set(localKeys);
  return hits.filter(({ key }) => {
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
