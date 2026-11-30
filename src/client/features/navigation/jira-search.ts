import { useEffect, useState } from "react";
import type { Issue } from "@/shared/issue-model";
import type { IssueSearchQuery } from "@/shared/issue-search-query";

type JiraSearch = { status: "loading" | "unavailable" } | { status: "ready"; hits: Issue[] };

export function useJiraSearch({ q, filters, ordering }: IssueSearchQuery): JiraSearch | undefined {
  const request = q.trim() || filters.length
    ? String(new URLSearchParams({ q: q.trim(), filters: JSON.stringify(filters), ordering }))
    : "";
  const [answer, setAnswer] = useState<{ request: string; result: JiraSearch }>();
  useEffect(() => {
    if (!request) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const search = async () => {
      try {
        const response = await fetch(`/api/search?${request}`, { signal: abort.signal, cache: "no-store" });
        if (!response.ok) throw new Error("Jira search failed");
        const hits: Issue[] = await response.json();
        if (!abort.signal.aborted) setAnswer({ request, result: { status: "ready", hits } });
      } catch {
        if (!abort.signal.aborted) setAnswer({ request, result: { status: "unavailable" } });
      }
    };
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(search, 250);
    };
    schedule();
    window.addEventListener("online", schedule);
    return () => {
      clearTimeout(timer);
      abort.abort();
      window.removeEventListener("online", schedule);
    };
  }, [request]);
  if (!request) return undefined;
  return answer?.request === request ? answer.result : { status: "loading" };
}
