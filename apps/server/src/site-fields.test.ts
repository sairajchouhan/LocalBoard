import { expect, test } from "bun:test";
import { issueProjection } from "./issue-projection";
import { FIELD_RETRY_MS, siteFieldReader } from "./site-fields";

const sprintField = { id: "customfield_10020", schema: { custom: "com.pyxis.greenhopper.jira:gh-sprint" } };
const summary = { id: "summary", schema: { system: "summary" } };

test("a Sprint field created after start is found once a board has a sprint catalog", async () => {
  let clock = 0;
  let site: unknown[] = [summary];
  let reads = 0;
  let saved: unknown[] | null = null;
  const fields = siteFieldReader({
    read: async () => (reads++, site),
    cached: () => saved,
    save: (value) => { saved = value; },
    now: () => clock,
  });

  expect(fields.due(false)).toBe(true);
  expect(issueProjection(await fields.read()).sprint).toBeUndefined();
  // A site without sprint boards keeps the one successful read.
  clock += 10 * FIELD_RETRY_MS;
  expect(fields.due(false)).toBe(false);

  // The first Scrum project creates the Sprint field; a board with a sprint catalog reads the list again, throttled.
  site = [summary, sprintField];
  expect(fields.due(true)).toBe(true);
  await fields.read();
  clock += FIELD_RETRY_MS - 1;
  expect(fields.due(true)).toBe(false);
  clock += 1;
  expect(fields.due(true)).toBe(true);
  const projection = issueProjection(await fields.read());
  expect(projection.sprint).toBe("customfield_10020");
  expect(projection.fields).toContain("customfield_10020");
  expect(reads).toBe(3);
});

test("a failed read makes the field list due again", async () => {
  let clock = 0;
  let fail = true;
  const fields = siteFieldReader({
    read: async () => {
      if (fail) throw new Error("offline");
      return [summary];
    },
    cached: () => [summary, sprintField],
    save: () => {},
    now: () => clock,
  });
  // A failed read falls back to the cached list and retries a minute later.
  expect(issueProjection(await fields.read()).sprint).toBe("customfield_10020");
  expect(fields.due(false)).toBe(false);
  clock += FIELD_RETRY_MS;
  expect(fields.due(false)).toBe(true);
  fail = false;
  await fields.read();
  expect(fields.due(false)).toBe(false);
});
