import type { JiraRequest } from "./jira";

/**
 * A project's epics (Linear's projects) read on their own, never off a board: Jira's board filters may leave epics out (the SPR
 * board's does), and the Epics page lists every epic of every configured space.
 */

/** JQL for one project's epics: Jira's own names for its level-one types, newest first, only what changed since `since`. */
export function epicJql(project: string, types: readonly string[], now: number, since?: number) {
  const clauses = [`project = ${JSON.stringify(project)}`, `issuetype IN (${types.map((t) => JSON.stringify(t)).join(", ")})`];
  // Relative minutes avoid JQL's profile-timezone date parsing, as the board's incremental sync does; a minute of overlap.
  if (since !== undefined) clauses.push(`updated >= -${Math.ceil((now - since) / 60_000) + 1}m`);
  return `${clauses.join(" AND ")} ORDER BY updated DESC`;
}

/** The epics Jira returns for `project`, page by page: all of them, or those updated since `since`. */
export async function readEpics(
  jira: JiraRequest,
  { project, types, fields, since, now = Date.now() }: {
    project: string;
    types: readonly string[];
    /** The issue projection's `fields` list (server/issue-projection.ts), split for the search API. */
    fields: string;
    since?: number;
    now?: number;
  },
): Promise<any[]> {
  const epics: any[] = [];
  let nextPageToken: string | undefined;
  do {
    const page = await jira<{ issues?: any[]; nextPageToken?: string }>("/rest/api/3/search/jql", {
      method: "POST",
      body: JSON.stringify({
        jql: epicJql(project, types, now, since),
        fields: fields.split(","),
        maxResults: 100,
        ...(nextPageToken ? { nextPageToken } : {}),
      }),
    });
    epics.push(...(page.issues ?? []));
    nextPageToken = page.nextPageToken;
  } while (nextPageToken);
  return epics;
}
