import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { createInboxEnrichmentStore } from "./inbox-enrichment-store";

test("a row summary stored in an earlier wording is computed again, not shown", () => {
  const db = new Database(":memory:");
  const store = createInboxEnrichmentStore(db, () => 1_000);
  db.run(
    "INSERT INTO inbox_enrichment (group_id, head_id, updated_at, summary_json) VALUES ('g', 'h', 1000, ?)",
    [JSON.stringify({ summaryLine: "Sam → Done" })],
  );
  expect(store.get("g", "h")).toBeUndefined();

  store.put("g", "h", { summaryLine: "Moved to Done by Sam" });
  expect(store.get("g", "h")).toEqual({ updatedAt: 1_000, enrichment: { summaryLine: "Moved to Done by Sam" } });
});
