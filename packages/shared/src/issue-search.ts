import type { Issue } from "./issue-model";
import { matchRank } from "./search-rank";
import { indexedIssueText, searchableIssueText, type SearchTextLookup } from "./issue-search-text";
import { valuesFor } from "./view-model";
import { epicOf, type IssueLookup } from "./epics";
import { parseQuery, shorthandKey, type SearchFilter, type SearchOrdering } from "./issue-search-query";

/** BJ-62: `@name` refines search to issues assigned to someone whose name (any word of it) or id starts with it.
 *  The same prefixes work for account IDs and display names. */
const assignedTo = (i: Issue, person: string) =>
  !!i.assignee &&
  (i.assignee.id.toLowerCase().startsWith(person) ||
    i.assignee.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(person)));

const RESULT_LIMIT = 50;
const lastResults = new WeakMap<ReadonlyMap<string, Issue>, readonly Issue[]>();
type Match = { rank: number; date: string; issue: Issue; tied?: boolean };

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
  const equal = matches.find((match) => match.rank === rank && match.date === date);
  if (equal) equal.tied = true;
  matches.splice(lo, 0, { rank, date, issue, tied: !!equal });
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
export function issueMatcher(q: string, ordering: SearchOrdering = "relevance", lookup?: SearchTextLookup) {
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
  const add = (issue: Issue) => {
    const issueDate = byCreated ? (issue.created ?? "") : issue.updated;
    if (issue.key === exact) {
      keepMatch(matches, issue, byRelevance ? -1 : 0, issueDate);
      return;
    }
    if (hasPeople && !people.every((person) => assignedTo(issue, person))) return;
    const worst = matches.length === RESULT_LIMIT ? matches[RESULT_LIMIT - 1] : undefined;
    if (!byRelevance && worst && issueDate < worst.date) return;
    let rank = 0;
    if (hasTerms) {
      const text = indexedIssueText(issue, lookup);
      const { title } = text;
      // Once the top 50 cannot admit another body-only match, check the title before searching any body text.
      const titleRequired = byRelevance && worst && (worst.rank < 6 || (worst.rank === 6 && issueDate < worst.date));
      if (titleRequired && !includesAll(title, rankWords)) return;
      // A heading match needs no lowercased copy of the description or comments.
      const headingMatches = text.fullText === undefined && matchesText(text.heading);
      if (!headingMatches && !matchesText(searchableIssueText(text))) return;
      if (byRelevance) rank = titleRequired || includesAll(title, rankWords) ? matchRank(title, rankQuery) : 6;
    } else if (byRelevance) {
      rank = issue.summary ? 1 : 0;
    }
    keepMatch(matches, issue, rank, issueDate);
  }
  return {
    add,
    results: () => matches.map(({ issue }) => issue),
    hasTies: () => matches.some(({ tied }) => tied),
  };
}

export function matchIssues(issues: ReadonlyMap<string, Issue>, q: string, ordering: SearchOrdering = "relevance", lookup?: SearchTextLookup): readonly Issue[] {
  const matcher = issueMatcher(q, ordering, lookup);
  for (const issue of issues.values()) matcher.add(issue);
  const results = matcher.results();
  const previous = lastResults.get(issues);
  if (previous?.length === results.length && results.every((issue, index) => issue === previous[index])) return previous;
  lastResults.set(issues, results);
  return results;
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

