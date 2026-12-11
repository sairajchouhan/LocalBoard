import { expect, test } from "bun:test";
import { createJiraOptions } from "./jira-options";

test("option catalogs deduplicate projects, share requests, and keep per-endpoint fallbacks", async () => {
  const paths: string[] = [];
  const options = createJiraOptions({
    projectKeys: () => ["EMPTY", "WORK", "EMPTY"],
    jira: async (path) => {
      paths.push(path);
      if (path === "/rest/api/3/priority")
        return Response.json([{ id: "1", name: "High", iconUrl: "ignored" }]).json();
      if (path.startsWith("/rest/api/3/user/assignable/"))
        return Response.json([
          { accountType: "atlassian", accountId: "1", displayName: " Active user " },
          { accountType: "atlassian", accountId: "2", active: false },
          { accountType: "app", accountId: "3" },
        ]).json();
      if (path.endsWith("/EMPTY/versions"))
        return Response.json([
          {
            id: "v1",
            name: "Current",
            self: "ignored",
            projectId: 1,
            description: "Spring release",
            startDate: "2026-11-01",
            releaseDate: "2026-12-05",
            released: false,
            archived: false,
            overdue: false,
          },
          { id: "v2", name: "Archived", archived: true, released: true, releaseDate: "2025-01-10" },
        ]).json();
      if (path.endsWith("/WORK/issuetypes"))
        return Response.json({ issueTypes: [{ name: "Task", hierarchyLevel: 0 }] }).json();
      throw new Error("Optional Jira source unavailable");
    },
  });

  const pending = options();
  expect(options()).toBe(pending);
  expect(await pending).toEqual({
    priorities: [{ id: "1", name: "High" }],
    users: [{ id: "1", name: "Active user" }],
    labels: [],
    versions: {
      EMPTY: [
        {
          id: "v1",
          name: "Current",
          description: "Spring release",
          startDate: "2026-11-01",
          releaseDate: "2026-12-05",
          released: false,
          archived: false,
        },
        // Kept, so issues still on it can name its date; the milestone picker leaves it out.
        { id: "v2", name: "Archived", archived: true, released: true, releaseDate: "2025-01-10" },
      ],
      WORK: [],
    },
    types: { EMPTY: [], WORK: [{ name: "Task", hierarchyLevel: 0 }] },
  });
  expect(options()).toBe(pending);
  expect(paths).toHaveLength(7);
  expect(paths).toContain("/rest/api/3/user/assignable/multiProjectSearch?projectKeys=EMPTY%2CWORK&maxResults=1000");
});

test("a catalog a picker opens with can be read again past the cache", async () => {
  let reads = 0;
  const options = createJiraOptions({
    now: () => 1_000,
    projectKeys: () => [],
    jira: async (path) => {
      if (path === "/rest/api/3/priority") return Response.json([{ id: String(++reads), name: `P${reads}` }]).json();
      if (path.startsWith("/rest/api/3/user/assignable/")) return Response.json([]).json();
      if (path.startsWith("/rest/api/3/label")) return Response.json({ values: [] }).json();
      throw new Error(`Unexpected Jira read: ${path}`);
    },
  });
  expect((await options()).priorities).toEqual([{ id: "1", name: "P1" }]);
  // Cached well inside the ten minutes.
  expect((await options()).priorities).toEqual([{ id: "1", name: "P1" }]);
  // A picker that opened now sees the version someone added in Jira since.
  expect((await options({ refresh: true })).priorities).toEqual([{ id: "2", name: "P2" }]);
  expect((await options()).priorities).toEqual([{ id: "2", name: "P2" }]);
});

test("a failed expired load cannot evict the replacement, while a current failure can retry", async () => {
  const first = Promise.withResolvers<Response>(), second = Promise.withResolvers<Response>();
  let now = 0, count = 0;
  const options = createJiraOptions({
    now: () => now,
    projectKeys: () => [],
    jira: async (path) => {
      if (path.startsWith("/rest/api/3/label")) return Response.json({ values: [] }).json();
      if (path !== "/rest/api/3/priority") throw new Error(`Unexpected Jira read: ${path}`);
      count++;
      if (count === 1) return (await first.promise).json();
      if (count === 2) return (await second.promise).json();
      return Response.json([]).json();
    },
  });
  const expired = options();
  now = 600_000;
  const replacement = options();
  expect(replacement).not.toBe(expired);

  first.reject(new Error("First read failed"));
  await expect(expired).rejects.toThrow("First read failed");
  expect(options()).toBe(replacement);

  second.reject(new Error("Replacement failed"));
  await expect(replacement).rejects.toThrow("Replacement failed");
  expect(await options()).toEqual({ priorities: [], users: [], labels: [], versions: {}, types: {} });
  expect(count).toBe(3);
});
