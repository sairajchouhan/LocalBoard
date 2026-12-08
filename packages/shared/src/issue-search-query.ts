export const SEARCH_FILTER_FIELDS = [
  ["status", "Status"],
  ["priority", "Priority"],
  ["labels", "Labels"],
  ["board", "Space"],
  ["assignee", "Assignee"],
  ["epic", "Epic"],
  ["type", "Type"],
] as const;

export const SEARCH_ORDERINGS = [
  ["relevance", "Most relevant"],
  ["updatedAt", "Last updated"],
  ["createdAt", "Last created"],
] as const;

export type SearchFilter = {
  field: (typeof SEARCH_FILTER_FIELDS)[number][0];
  values: string[];
  op?: "is" | "isNot";
};
export type SearchOrdering = (typeof SEARCH_ORDERINGS)[number][0];
export type IssueSearchQuery = { q: string; filters: SearchFilter[]; ordering: SearchOrdering };

export function shorthandKey(q: string): string | undefined {
  const match = /^([A-Za-z]+)[- ]?([1-9]\d{0,8})$/.exec(q.trim());
  return match ? `${match[1]!.toUpperCase()}-${Number(match[2])}` : undefined;
}

export function parseQuery(q: string) {
  const lower = q.toLowerCase();
  const rest = lower.replace(/"[^"]*"?/g, " ").split(/\s+/).filter(Boolean);
  return {
    phrases: [...lower.matchAll(/"([^"]*)"?/g)].map((m) => m[1]!.trim()).filter(Boolean),
    words: rest.filter((w) => !w.startsWith("@")),
    people: rest.filter((w) => /^@./.test(w)).map((w) => w.slice(1)),
  };
}

export function parseIssueSearch(params: URLSearchParams): IssueSearchQuery | null {
  const q = params.get("q")?.trim() ?? "";
  const ordering = SEARCH_ORDERINGS.find(([value]) => params.get("ordering") === value)?.[0] ?? "relevance";
  const raw = params.get("filters") ?? "[]";
  if (q.length > 500 || raw.length > 4_000) return null;
  try {
    const entries: unknown = JSON.parse(raw);
    if (!Array.isArray(entries) || entries.length > SEARCH_FILTER_FIELDS.length) return null;
    const filters: SearchFilter[] = [];
    for (const entry of entries as unknown[]) {
      if (!entry || typeof entry !== "object" || !("field" in entry) || !("values" in entry)) return null;
      const field = SEARCH_FILTER_FIELDS.find(([key]) => key === entry.field)?.[0];
      const { values } = entry;
      const op = "op" in entry ? entry.op : undefined;
      if (
        !field ||
        !Array.isArray(values) ||
        !values.length ||
        !values.every((value): value is string => typeof value === "string" && value.length > 0 && value.length <= 255) ||
        (op !== undefined && op !== "is" && op !== "isNot")
      ) return null;
      filters.push({ field, values, op });
    }
    return { q, filters, ordering };
  } catch {
    return null;
  }
}
