import { expect, test } from "bun:test";
import { confluenceCoverage } from "./atlassian-notification-activity";
import { JiraError } from "./jira";

const refused = (status: number) => async () => {
  throw new JiraError("GET", "/wiki/api/v2/spaces", status, "nope");
};

test("a site without Confluence says it is unavailable, naming Jira's answer", async () => {
  const coverage = await confluenceCoverage(refused(401));
  expect(coverage.status).toBe("unavailable");
  expect(coverage.detail).toContain("401");
});

test("a Confluence this account can read is covered by the shared bell", async () => {
  const coverage = await confluenceCoverage(async (path) => {
    expect(path).toContain("/wiki/");
    return { results: [] };
  });
  expect(coverage.status).toBe("connected");
});

test("Confluence that couldn't be checked is degraded, never unavailable", async () => {
  const coverage = await confluenceCoverage(async () => {
    throw new TypeError("fetch failed");
  });
  expect(coverage.status).toBe("degraded");
});
