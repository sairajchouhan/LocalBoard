import { expect, test } from "bun:test";
import { searchMentionPeople } from "./jira-people";

test("mention lookups preserve scope and return only eligible Jira accounts", async () => {
  const requested: string[] = [];
  const jira = async (path: string) => {
    requested.push(path);
    return Response.json([
      { accountType: "atlassian", accountId: "member", displayName: " Member " },
      { accountType: "atlassian", accountId: "disabled", active: false },
      { accountType: "app", accountId: "bot" },
      { accountType: "customer", accountId: "guest" },
      { accountId: "unknown" },
    ]).json();
  };
  expect(await searchMentionPeople(jira, "A&B", "TEST-2")).toEqual([{ id: "member", name: "Member" }]);
  expect(await searchMentionPeople(jira, "", "TEST-2")).toHaveLength(1);
  expect(await searchMentionPeople(jira, "Pri")).toHaveLength(1);
  expect(requested).toEqual([
    "/rest/api/3/user/viewissue/search?query=A%26B&maxResults=20&issueKey=TEST-2",
    "/rest/api/3/user/assignable/search?query=&maxResults=20&issueKey=TEST-2",
    "/rest/api/3/user/search?query=Pri&maxResults=20",
  ]);
});

test("mention search falls back on a rejected issue lookup and preserves a successful empty result", async () => {
  const paths: string[] = [];
  let unavailable = true;
  const jira = async (path: string) => {
    paths.push(path);
    if (unavailable && path.includes("issueKey=")) throw new Error("Issue search unavailable");
    return Response.json([]).json();
  };
  expect(await searchMentionPeople(jira, "Pri", "TEST-2")).toEqual([]);
  expect(paths).toEqual([
    "/rest/api/3/user/viewissue/search?query=Pri&maxResults=20&issueKey=TEST-2",
    "/rest/api/3/user/search?query=Pri&maxResults=20",
  ]);

  paths.length = 0;
  unavailable = false;
  expect(await searchMentionPeople(jira, "Pri", "TEST-2")).toEqual([]);
  expect(paths).toEqual(["/rest/api/3/user/viewissue/search?query=Pri&maxResults=20&issueKey=TEST-2"]);
});
