import { expect, test } from "bun:test";
import { epicJql, readEpics } from "./jira-epics";

test("a project's epics are searched by its own level-one type names, newest first", () => {
  expect(epicJql("SPR", ["Epic"], Date.parse("2026-12-11T12:00:00Z"))).toBe(
    'project = "SPR" AND issuetype IN ("Epic") ORDER BY updated DESC',
  );
  // A renamed epic type and a second level-one type are searched too, and a sync only asks for what changed.
  expect(epicJql("SPR", ["Theme", "Initiative"], Date.parse("2026-12-11T12:00:00Z"), Date.parse("2026-12-11T11:30:00Z"))).toBe(
    'project = "SPR" AND issuetype IN ("Theme", "Initiative") AND updated >= -31m ORDER BY updated DESC',
  );
});

test("every page of a project's epics is read", async () => {
  const sent: any[] = [];
  const pages = [
    { issues: [{ key: "SPR-26" }], nextPageToken: "second" },
    { issues: [{ key: "SPR-27" }] },
  ];
  const epics = await readEpics(
    (async (path: string, init?: RequestInit) => {
      expect(path).toBe("/rest/api/3/search/jql");
      sent.push(JSON.parse(String(init?.body)));
      return pages[sent.length - 1];
    }) as any,
    { project: "SPR", types: ["Epic"], fields: "summary,issuetype,project", now: Date.parse("2026-12-11T12:00:00Z") },
  );
  expect(epics.map(({ key }) => key)).toEqual(["SPR-26", "SPR-27"]);
  expect(sent[0]).toMatchObject({ jql: 'project = "SPR" AND issuetype IN ("Epic") ORDER BY updated DESC', fields: ["summary", "issuetype", "project"] });
  expect(sent[1].nextPageToken).toBe("second");
});
