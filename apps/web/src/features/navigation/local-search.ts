import { useEffect, useMemo, useState } from "react";
import type { Issue } from "@localboard/shared/issue-model";
import type { SearchFilter, SearchOrdering } from "@localboard/shared/issue-search-query";
import { canSearchMirror, type LocalSearchResult } from "@localboard/shared/local-search";
import { get, useStore } from "../../state/store";
import { hasWorkspaceSearchEdits } from "../../state/local-edits";
import { fetchJson, isIssueBootPending, useSearchText } from "../../state/server-data";

export function useLocalSearch(all: ReadonlyMap<string, Issue>, q: string, filters: SearchFilter[], ordering: SearchOrdering = "relevance", active = true) {
  const revision = useStore((s) => s.mirrorRevision);
  const total = useStore((s) => s.propertySync.total);
  const pending = useStore((s) => s.pendingWrites);
  const eligible = canSearchMirror(all.size, revision, total, isIssueBootPending(), pending > 0 || hasWorkspaceSearchEdits(), filters);
  const params = new URLSearchParams({ q, filters: JSON.stringify(filters), ordering, revision: String(revision) }).toString();
  const [answer, setAnswer] = useState<{ params: string; all: ReadonlyMap<string, Issue>; result: LocalSearchResult | null }>();
  const current = answer?.params === params && answer.all === all ? answer : undefined;
  const fallback = !eligible || current?.result === null;
  const text = useSearchText(active && fallback);
  useEffect(() => {
    if (!active || !eligible) return;
    const controller = new AbortController();
    void fetchJson<LocalSearchResult>(`/api/local-search?${params}`, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      if (get().mirrorRevision !== revision || get().issues !== all || hasWorkspaceSearchEdits()) return;
      if (result.revision !== revision || !Array.isArray(result.keys) || result.keys.length > 50 ||
        new Set(result.keys).size !== result.keys.length || result.keys.some((key) => typeof key !== "string" || !all.has(key)))
        throw new Error("Stale local search");
      setAnswer({ params, all, result });
    }).catch(() => {
      if (!controller.signal.aborted) setAnswer({ params, all, result: null });
    });
    return () => controller.abort();
  }, [active, eligible, params, revision, all]);
  const results = useMemo(() => current?.result?.keys.map((key) => all.get(key)!) ?? [], [current, all]);
  return { fallback, results, text: fallback ? text : current ? "ready" as const : "loading" as const };
}
