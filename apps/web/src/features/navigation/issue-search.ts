import { adfToText } from "../../state/document-text";
import { type Issue } from "@localboard/shared/issue-model";
import { matchRank } from "@localboard/shared/search-rank";
import type { IssueResource } from "@localboard/shared/issue-resource";
import { indexedIssueText, searchableIssueText, type SearchTextLookup } from "@localboard/shared/issue-search-text";

import { valuesFor } from "@localboard/shared/view-model";
import { epicOf, type IssueLookup } from "@localboard/shared/epics";
import { parseQuery, shorthandKey, type SearchFilter, type SearchOrdering } from "@localboard/shared/issue-search-query";

export { parseQuery, shorthandKey, SEARCH_ORDERINGS } from "@localboard/shared/issue-search-query";
export type { SearchFilter, SearchOrdering } from "@localboard/shared/issue-search-query";

/** BJ-62: `@name` refines search to issues assigned to someone whose name (any word of it) or id starts with it.
 *  The same prefixes work for account IDs and display names. */
const assignedTo = (i: Issue, person: string) =>
  !!i.assignee &&
  (i.assignee.id.toLowerCase().startsWith(person) ||
    i.assignee.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(person)));

const RESULT_LIMIT = 50;
const lastResults = new WeakMap<ReadonlyMap<string, Issue>, readonly Issue[]>();
type Match = { rank: number; date: string; issue: Issue };

function keepMatch(matches: Match[], issue: Issue, rank: number, date: string) {
  if (matches.length === RESULT_LIMIT) {
    const worst = matches[RESULT_LIMIT - 1]!;
    if (rank > worst.rank || (rank === worst.rank && date < worst.date)) return;
  }
  let lo = 0;
  let hi = matches.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const other = matches[mid]!;
    // For equal rank and date, later issues in mirror order come first.
    if (rank < other.rank || (rank === other.rank && date >= other.date)) hi = mid;
    else lo = mid + 1;
  }
  matches.splice(lo, 0, { rank, date, issue });
  if (matches.length > RESULT_LIMIT) matches.pop();
}

function includesAll(haystack: string, needles: readonly string[]) {
  for (let i = 0; i < needles.length; i++) {
    if (!haystack.includes(needles[i]!)) return false;
  }
  return true;
}

/** Issues whose key, title, description or comments hold every typed word and quoted phrase: the key the query names
 *  first, then title matches, then the most recently updated (top 50). */
export function matchIssues(issues: ReadonlyMap<string, Issue>, q: string, ordering: SearchOrdering = "relevance", lookup?: SearchTextLookup): readonly Issue[] {
  const { phrases, words, people } = parseQuery(q);
  const terms = [...phrases, ...words];
  const exact = shorthandKey(q) ?? q.trim().toUpperCase();
  const rankQuery = terms.join(" ").trim();
  const rankWords = rankQuery ? rankQuery.split(/\s+/) : [];
  // Try longer terms first to reject non-matches earlier. Rank titles with the original order.
  terms.sort((a, b) => b.length - a.length);
  const singleTerm = terms.length === 1 ? terms[0] : undefined;
  const matchesText = singleTerm === undefined
    ? (text: string) => includesAll(text, terms)
    : (text: string) => text.includes(singleTerm);
  const byRelevance = ordering === "relevance";
  const byCreated = ordering === "createdAt";
  const hasPeople = people.length > 0;
  const hasTerms = terms.length > 0;
  const matches: Match[] = [];
  for (const issue of issues.values()) {
    const issueDate = byCreated ? (issue.created ?? "") : issue.updated;
    if (issue.key === exact) {
      keepMatch(matches, issue, byRelevance ? -1 : 0, issueDate);
      continue;
    }
    if (hasPeople && !people.every((person) => assignedTo(issue, person))) continue;
    const worst = matches.length === RESULT_LIMIT ? matches[RESULT_LIMIT - 1] : undefined;
    if (!byRelevance && worst && issueDate < worst.date) continue;
    let rank = 0;
    if (hasTerms) {
      const text = indexedIssueText(issue, lookup);
      const { title } = text;
      // Once the top 50 cannot admit another body-only match, check the title before searching any body text.
      const titleRequired = byRelevance && worst && (worst.rank < 6 || (worst.rank === 6 && issueDate < worst.date));
      if (titleRequired && !includesAll(title, rankWords)) continue;
      // A heading match needs no lowercased copy of the description or comments.
      const headingMatches = text.fullText === undefined && matchesText(text.heading);
      if (!headingMatches && !matchesText(searchableIssueText(text))) continue;
      if (byRelevance) rank = titleRequired || includesAll(title, rankWords) ? matchRank(title, rankQuery) : 6;
    } else if (byRelevance) {
      rank = issue.summary ? 1 : 0;
    }
    keepMatch(matches, issue, rank, issueDate);
  }
  const results = matches.map(({ issue }) => issue);
  // Let the palette keep its rows when a keystroke returns the same issues in the same order.
  const previous = lastResults.get(issues);
  if (previous?.length === results.length && results.every((issue, index) => issue === previous[index])) return previous;
  lastResults.set(issues, results);
  return results;
}

export type DocumentMatch = { issue: Issue; resource: IssueResource };
/** Documents whose title or body holds every typed word and quoted phrase (every document for an empty query): title
 *  matches first, then the most recently updated (top 50). */
export function matchDocuments(issues: Map<string, Issue>, q: string): DocumentMatch[] {
  const { phrases, words } = parseQuery(q);
  const terms = [...phrases, ...words];
  const documents: DocumentMatch[] = [];
  for (const issue of issues.values()) {
    if (!issue.resources) continue;
    for (const resource of issue.resources)
      if (resource.kind === "document") documents.push({ issue, resource });
  }
  return documents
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
