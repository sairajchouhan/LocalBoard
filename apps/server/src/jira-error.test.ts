import { describe, expect, test } from "bun:test";
import { JiraError, JiraTimeout } from "./jira";
import { jiraIssueSearchResponse } from "./jira-issue-search";

describe("JiraError.reason classification", () => {
  test("classifies 401, 403, 404, 413, 400, 429, and 5xx clearly without leaking raw HTTP codes", () => {
    expect(new JiraError("GET", "/rest/api/3/issue/A-1", 401, "").reason).toContain("API token");
    expect(new JiraError("POST", "/rest/api/3/issue/A-1", 403, "").reason).toContain("permission");
    expect(new JiraError("GET", "/rest/api/3/issue/A-1", 404, "").reason).toContain("could not find");
    expect(new JiraError("POST", "/rest/api/3/issue/A-1/attachments", 413, "").reason).toContain("larger than Jira allows");
    expect(
      new JiraError(
        "POST",
        "/rest/api/3/issue/A-1/attachments",
        413,
        JSON.stringify({ errorMessages: ["The file is too large for Jira."] }),
      ).reason,
    ).toBe("The file is too large for Jira.");
    expect(
      new JiraError(
        "POST",
        "/rest/api/3/issue",
        400,
        JSON.stringify({ errors: { customfield_10042: "Team is required." } }),
      ).reason,
    ).toBe("customfield_10042: Team is required. — complete this required field in Jira.");
    expect(new JiraError("POST", "/rest/api/3/issue", 400, "").reason).toContain("field value isn't valid");
    expect(new JiraError("PUT", "/rest/api/3/issue/A-1", 429, "").reason).toContain("rate-limited");
    expect(new JiraError("PUT", "/rest/api/3/issue/A-1", 503, "").reason).toContain("temporarily unavailable");
  });
});

describe("jiraIssueSearchResponse error classification", () => {
  test("returns 401 with auth flag on expired token, 403 on permission error, and 503 on timeout", async () => {
    const url = "http://127.0.0.1:4747/api/search?q=billing&filters=[]&ordering=relevance";
    const authRes = await jiraIssueSearchResponse(async () => {
      throw new JiraError("GET", "/rest/api/3/search/jql", 401, "");
    })(new Request(url));
    expect(authRes.status).toBe(401);
    expect(await authRes.json()).toMatchObject({ auth: true });

    const permRes = await jiraIssueSearchResponse(async () => {
      throw new JiraError("GET", "/rest/api/3/search/jql", 403, "");
    })(new Request(url));
    expect(permRes.status).toBe(403);
    expect((await permRes.json()).error).toContain("permission");

    const timeoutRes = await jiraIssueSearchResponse(async () => {
      throw new JiraTimeout("GET", "/rest/api/3/search/jql", 30_000);
    })(new Request(url));
    expect(timeoutRes.status).toBe(503);
    expect((await timeoutRes.json()).error).toContain("timed out");
  });
});
