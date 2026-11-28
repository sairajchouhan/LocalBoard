import { expect, test } from "bun:test";
import { propertyEntries } from "./issue-projection";

test("property polls expose only matching-revision enrichment and count stale rows", () => {
  const issue = (key: string) => ({
    key, boards: [1], summary: key, status: "todo", assignee: null, labels: [], comments: 0, updated: "2", resolved: null,
    links: ["https://example.com/shared"],
  });
  const fresh = issue("TEST-1"), stale = issue("TEST-2");
  const enrichment = JSON.stringify({
    remoteLinks: ["https://example.com/shared", "https://example.com/external"],
    watchersComplete: false,
    errors: ["Watcher list unavailable"],
  });
  const rows = [
    { key: fresh.key, slim: JSON.stringify(fresh), source_updated: "2", data: enrichment },
    { key: stale.key, slim: JSON.stringify(stale), source_updated: "1", data: enrichment },
  ];

  expect(propertyEntries(rows, 0)).toEqual({
    entries: {
      "TEST-1": {
        ...fresh,
        links: ["https://example.com/shared", "https://example.com/external"],
        watchersComplete: false,
        errors: ["Watcher list unavailable"],
      },
      "TEST-2": stale,
    },
    progress: { total: 2, pending: 1, completed: 1, errors: 1 },
  });
  expect(propertyEntries(rows, 3).progress.pending).toBe(3);
});
