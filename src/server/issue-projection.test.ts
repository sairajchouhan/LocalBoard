import { expect, test } from "bun:test";
import { projectProperty } from "./issue-projection";

test("property polls expose only matching-revision enrichment", () => {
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
  expect(projectProperty({ key: fresh.key, slim: JSON.stringify(fresh), source_updated: "2", data: enrichment })).toEqual({
    entry: {
      ...fresh,
      remoteLinks: ["https://example.com/shared", "https://example.com/external"],
      links: ["https://example.com/shared", "https://example.com/external"],
      watchersComplete: false,
      errors: ["Watcher list unavailable"],
    },
    status: "error",
  });
  expect(projectProperty({ key: stale.key, slim: JSON.stringify(stale), source_updated: "1", data: enrichment })).toEqual({
    entry: stale,
    status: "pending",
  });
});
