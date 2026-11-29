import type { JiraOptions } from "@/shared/issue-model";
import { jiraUser } from "@/shared/person-name";
import type { jira as jiraRequest } from "./jira";

const MAX_AGE_MS = 600_000;
type JiraVersion = JiraOptions["versions"][string][number] & { archived?: boolean };

export function createJiraOptions({
  jira, projectKeys, now = Date.now,
}: {
  jira: typeof jiraRequest;
  projectKeys: () => string[];
  now?: () => number;
}) {
  let cached: { at: number; value: Promise<JiraOptions> } | undefined;

  async function load(): Promise<JiraOptions> {
    const projects = [...new Set(projectKeys())];
    const [priorities, users, labels, versions, types] = await Promise.all([
      jira<JiraOptions["priorities"]>("/rest/api/3/priority"),
      projects.length
        ? jira<{ accountType?: string; active?: boolean }[]>(
            `/rest/api/3/user/assignable/multiProjectSearch?${new URLSearchParams({ projectKeys: projects.join(","), maxResults: "1000" })}`,
          )
        : [],
      jira<{ values: string[] }>("/rest/api/3/label?maxResults=1000").then(
        (r) => r.values,
        () => [],
      ),
      Promise.all(
        projects.map(
          async (key) =>
            [
              key,
              (
                await jira<JiraVersion[]>(`/rest/api/3/project/${encodeURIComponent(key)}/versions`).catch(
                  () => [],
                )
              )
                .filter((v) => !v.archived)
                .map((v) => ({ id: v.id, name: v.name })),
            ] as const,
        ),
      ),
      // Each project's issue types and where they sit in Jira's hierarchy (Epic 1, Task 0, Subtask -1), so a new parent gets a type Jira accepts.
      Promise.all(
        projects.map(
          async (key) =>
            [
              key,
              (
                await jira<{ issueTypes: NonNullable<JiraOptions["types"]>[string] }>(
                  `/rest/api/3/issue/createmeta/${encodeURIComponent(key)}/issuetypes`,
                ).catch(() => ({ issueTypes: [] }))
              ).issueTypes.map((t) => ({ name: t.name, hierarchyLevel: t.hierarchyLevel })),
            ] as const,
        ),
      ),
    ]);
    return {
      priorities: priorities.map((p) => ({ id: p.id, name: p.name })),
      users: users.filter((u) => u.accountType === "atlassian" && u.active !== false).map(jiraUser),
      labels,
      versions: Object.fromEntries(versions),
      types: Object.fromEntries(types),
    };
  }

  return function options(): Promise<JiraOptions> {
    if (cached && now() - cached.at < MAX_AGE_MS) return cached.value;
    const value = load().catch((error) => {
      if (cached?.value === value) cached = undefined;
      throw error;
    });
    cached = { at: now(), value };
    return value;
  };
}
