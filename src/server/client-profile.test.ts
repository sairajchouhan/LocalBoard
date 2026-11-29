import { describe, expect, test } from "bun:test";
import { createClientProfile } from "./client-profile";

describe("createClientProfile", () => {
  test("coalesces concurrent lookups, caches the profile, and falls back offline", async () => {
    const store = new Map<string, string>();
    let reads = 0;
    const gate = Promise.withResolvers<unknown>();
    const clientInfo = createClientProfile({
      site: "https://team.atlassian.net",
      meta: { get: (k) => store.get(k), set: (k, v) => void store.set(k, v) },
      jira: async (path) => {
        expect(path).toBe("/rest/api/3/myself");
        reads++;
        return gate.promise;
      },
    });

    const first = clientInfo();
    const second = clientInfo();
    expect(reads).toBe(1);
    gate.resolve({ accountId: "acc-1", displayName: "Alex Rivera" });
    const [a, b] = await Promise.all([first, second]);
    expect(a).toEqual({
      site: "https://team.atlassian.net",
      user: { id: "acc-1", name: "Alex Rivera", avatar: undefined },
      namespace: "https://team.atlassian.net/acc-1",
    });
    expect(b).toEqual(a);
    expect(JSON.parse(store.get("profile")!)).toEqual(a.user);

    // A fresh instance offline falls back to the persisted profile in SQLite meta.
    const offline = createClientProfile({
      site: "https://team.atlassian.net",
      meta: { get: (k) => store.get(k), set: (k, v) => void store.set(k, v) },
      jira: async () => {
        throw new Error("Offline");
      },
    });
    expect(await offline()).toEqual(a);
  });

  test("rejects missing accountId without a cache and allows retry after failure", async () => {
    const store = new Map<string, string>();
    let attempt = 0;
    const clientInfo = createClientProfile({
      site: "https://team.atlassian.net",
      meta: { get: (k) => store.get(k), set: (k, v) => void store.set(k, v) },
      jira: async () => {
        attempt++;
        if (attempt === 1) return {};
        return { accountId: "acc-2", displayName: "Sam" };
      },
    });

    await expect(clientInfo()).rejects.toThrow("Jira did not return an account ID");
    expect(await clientInfo()).toEqual({
      site: "https://team.atlassian.net",
      user: { id: "acc-2", name: "Sam", avatar: undefined },
      namespace: "https://team.atlassian.net/acc-2",
    });
    expect(attempt).toBe(2);
  });
});
