import { fetchApi } from "@/client/lib/profile";
import { useEffect, useSyncExternalStore } from "react";
import type { Issue } from "@/shared/issue-model";
import type { IssueSearchQuery } from "@/shared/issue-search-query";
import { queryClient } from "@/client/state/store";

type JiraSearch = { status: "loading" | "unavailable" } | { status: "ready"; hits: Issue[] };
const searchKey = (request: string) => ["jira-search", request] as const;
const subscribe = (changed: () => void) => queryClient.getQueryCache().subscribe(changed);

export function useJiraSearch({ q, filters, ordering }: IssueSearchQuery): JiraSearch | undefined {
  const request = q.trim() || filters.length
    ? String(new URLSearchParams({ q: q.trim(), filters: JSON.stringify(filters), ordering }))
    : "";
  const read = () => queryClient.getQueryState<Issue[]>(searchKey(request));
  const result = useSyncExternalStore(subscribe, read, read);
  useEffect(() => {
    if (!request) return;
    const queryKey = searchKey(request);
    let timer: ReturnType<typeof setTimeout>;
    const search = () => void queryClient.prefetchQuery({
      queryKey,
      gcTime: Infinity,
      queryFn: async ({ signal }): Promise<Issue[]> => {
        const response = await fetchApi(`/api/search?${request}`, { signal, cache: "no-store" });
        if (!response.ok) throw new Error("Jira search failed");
        return response.json();
      },
    });
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(search, 250);
    };
    schedule();
    window.addEventListener("online", schedule);
    return () => {
      clearTimeout(timer);
      queryClient.removeQueries({ queryKey, exact: true });
      window.removeEventListener("online", schedule);
    };
  }, [request]);
  if (!request) return undefined;
  if (result?.fetchStatus === "fetching" || !result || result.status === "pending") return { status: "loading" };
  return result.status === "error" ? { status: "unavailable" } : { status: "ready", hits: result.data ?? [] };
}
