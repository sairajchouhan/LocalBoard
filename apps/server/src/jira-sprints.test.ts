import { expect, test } from "bun:test";
import { sprintFixture } from "../../../scripts/fixture-sprints";
import { boardEstimation, readSprints, refreshOpenSprints } from "./jira-sprints";
import { issueProjection } from "./issue-projection";
import { JiraError } from "./jira";

test("the sprint catalog advances even when Jira returns no updated issues", async () => {
  const fixture = sprintFixture();
  const jira = async <T>(path: string, init?: RequestInit): Promise<T> => {
    const url = new URL(path, "http://fixture");
    if (url.pathname.endsWith("/sprint")) url.searchParams.set("maxResults", "2");
    const response = await fixture.route(new Request(url, init), url);
    if (!response) throw new Error(`Unrouted: ${path}`);
    if (!response.ok) throw new JiraError(init?.method ?? "GET", path, response.status, await response.text());
    return response.status === 204 ? undefined as T : response.json();
  };
  expect(await readSprints(jira, 1)).toBeNull();
  const catalog = await readSprints(jira, 3);
  expect(catalog).toHaveLength(5);
  const config = await jira<{ estimation: unknown }>("/rest/agile/1.0/board/3/configuration");
  const estimation = boardEstimation(config.estimation);
  expect(estimation?.name).toBe("Story Points");
  const fields = await jira<unknown[]>("/rest/api/3/field");
  const projection = issueProjection(fields, new Set(estimation ? [estimation.fieldId] : []));
  const pagePath = `/rest/agile/1.0/board/3/issue?fields=${projection.fields}`;
  const full = await jira<{ issues: unknown[] }>(pagePath);
  const issue = full.issues.map(projection.slim).find(({ key }) => key === "PLAN-1");
  expect(issue).toMatchObject({ sprintIds: [30, 31], estimatesByField: { customfield_10482: 3 } });

  await jira("/rest/agile/1.0/sprint/31", { method: "POST", body: JSON.stringify({ state: "closed" }) });
  const incremental = await jira<{ issues: unknown[] }>(pagePath + "&jql=updated+%3E%3D+-2m");
  expect(incremental.issues).toHaveLength(0);
  await jira("/rest/agile/1.0/sprint/32", { method: "DELETE" });
  const refreshed = await refreshOpenSprints(jira, 3, catalog ?? []);
  expect(refreshed?.find(({ id }) => id === 31)).toMatchObject({ state: "closed", completeDate: expect.any(String) });
  expect(refreshed?.some(({ id }) => id === 32)).toBe(false);
  expect(issue?.sprintIds).toEqual([30, 31]);
});

test("the projection handles legacy sprint strings, null, and duplicate entries", () => {
  const projection = issueProjection([{ id: "customfield_42", schema: { custom: "com.pyxis.greenhopper.jira:gh-sprint" } }]);
  const raw = (value: unknown) => ({ key: "PLAN-1", fields: { status: { id: "todo" }, customfield_42: value } });
  expect(projection.slim(raw([{ id: 12 }, "com.atlassian.Sprint@1[id=13,state=ACTIVE]", { id: 12 }, null])).sprintIds).toEqual([12, 13]);
  expect(projection.slim(raw(null)).sprintIds).toBeUndefined();
  expect(issueProjection(null).fields).not.toContain("customfield_42");
});
