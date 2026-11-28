import { useEffect, useState, useSyncExternalStore } from "react";
import { QueryObserver } from "@tanstack/query-core";
import type { Issue } from "@/shared/issue-model";
import { pullRequestStatusIn, type PullRequest } from "@/shared/pull-requests";
import { queryClient } from "./query-client";

type PullRequestIssue = Pick<Issue, "key" | "prCount" | "prStatus">;
const queryScope = ["pull-requests"] as const;
type PullRequestKey = readonly [...typeof queryScope, string, number, string];
/** The issue's count and state are part of the key: when the mirror reports a pull request opened, reviewed or merged (from Jira or
 *  GitHub), the badge, card and menu read the list again instead of showing the old one for five minutes. */
const pullRequestQuery = (issue: PullRequestIssue, enabled = true) => ({
  queryKey: [...queryScope, issue.key, issue.prCount ?? 0, issue.prStatus ?? ""] satisfies PullRequestKey,
  queryFn: async (): Promise<PullRequest[]> => {
    const response = await fetch(`/api/issues/${encodeURIComponent(issue.key)}/pull-requests`);
    if (!response.ok) throw new Error("Could not read the pull requests.");
    return response.json();
  },
  enabled,
  staleTime: 5 * 60_000,
  retry: false,
});
/** The issue's pull requests from Jira's development panel and GitHub: one read per issue every five minutes, or when its count or
 *  state changes, shared by its badge, card and menu. */
export const fetchPullRequests = (issue: PullRequestIssue) => queryClient.fetchQuery(pullRequestQuery(issue));
export const prefetchPullRequests = (issue: PullRequestIssue) => queryClient.prefetchQuery(pullRequestQuery(issue));

/** `read`: whether mounting reads them (a single PR's badge needs its number, the issue's sidebar its list); otherwise this only
 *  shows what a hover or click read. */
export function usePullRequests(issue: PullRequestIssue, read = true) {
  const { key, prCount, prStatus } = issue;
  const [observer] = useState(
    () => new QueryObserver<PullRequest[], Error, PullRequest[], PullRequest[], PullRequestKey>(queryClient, pullRequestQuery(issue, read)),
  );
  useEffect(() => observer.setOptions(pullRequestQuery({ key, prCount, prStatus }, read)), [observer, key, prCount, prStatus, read]);
  const result = () => observer.getCurrentResult();
  return useSyncExternalStore((changed) => observer.subscribe(changed), result, result);
}

export function usePullRequestStatus(url: string) {
  const status = () => pullRequestStatusIn(queryClient.getQueriesData<PullRequest[]>({ queryKey: queryScope }), url);
  return useSyncExternalStore((changed) => queryClient.getQueryCache().subscribe(changed), status, status);
}
