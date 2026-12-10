import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { sprintBoard, sprintFixture } from "../../../scripts/fixture-sprints";
import { sprintWriteKey, type SprintCommand } from "@localboard/shared/jira-ops";
import { createJiraWrites } from "./jira-writes";
import { JiraError } from "./jira";
import { writeLedger } from "./write-ledger";

function setup(db: Database) {
  const fixture = sprintFixture();
  let lostCreate = false;
  const build = () => createJiraWrites({
    ledger: writeLedger(db), estimates: () => [], refresh: async () => null, workflowPlace: () => undefined,
    sprintBoard: (id) => id === sprintBoard.id,
    jira: async <T>(path: string, init?: RequestInit): Promise<T> => {
      const url = new URL(path, "http://fixture");
      const req = new Request(url, init);
      const response = await fixture.route(req, url);
      if (!response) throw new Error(`Unrouted fixture request: ${req.method} ${path}`);
      if (req.method === "POST" && path === "/rest/agile/1.0/sprint" && lostCreate) {
        lostCreate = false;
        throw new JiraError(req.method, path, 503, "Jira saved the sprint and the reply was lost.");
      }
      if (!response.ok) throw new JiraError(req.method, path, response.status, await response.text());
      return response.status === 204 ? undefined as T : response.json();
    },
  });
  return {
    fixture, loseCreateReply: () => { lostCreate = true; },
    command: (command: SprintCommand, client = crypto.randomUUID(), resend = false) =>
      build().applyOps(sprintWriteKey(3), [{ op: "sprint.manage", board: 3, client, command }], 3, false, resend),
  };
}

test("a sprint created before a lost answer is recovered with its requested goal after restart", async () => {
  using db = new Database(":memory:");
  const { fixture, command, loseCreateReply } = setup(db);
  const op: SprintCommand = { action: "create", details: { name: "Shipping", goal: "Get the build out." } };
  const client = crypto.randomUUID();
  loseCreateReply();
  expect(await command(op, client)).toMatchObject({ retry: true });
  expect(await command(op, client, true)).toMatchObject({ error: undefined });
  expect(fixture.values().filter((sprint) => sprint.name === "Shipping")).toEqual([
    expect.objectContaining({ goal: "Get the build out.", state: "future" }),
  ]);
});

test("completing with a new sprint recovers an uncertain creation and moves only unfinished issues", async () => {
  using db = new Database(":memory:");
  const { fixture, command, loseCreateReply } = setup(db);
  const op: SprintCommand = { action: "complete", id: 31, destination: { kind: "new", name: "Carryover" } };
  const client = crypto.randomUUID();
  loseCreateReply();
  expect(await command(op, client)).toMatchObject({ retry: true });
  expect(await command(op, client, true)).toMatchObject({ error: undefined });
  expect(await command(op, client, true)).toMatchObject({ error: undefined });
  const carry = fixture.values().filter(({ name }) => name === "Carryover");
  expect(carry).toHaveLength(1);
  expect(fixture.issues.get("PLAN-1")?.sprintIds).toEqual([30, carry[0]!.id]);
  expect(fixture.issues.get("PLAN-2")?.sprintIds).toEqual([31]);
  expect(fixture.values().find(({ id }) => id === 31)).toMatchObject({ state: "closed" });
});

test("a foreign sprint cannot be managed and completing to the backlog preserves closed history", async () => {
  using db = new Database(":memory:");
  const { fixture, command } = setup(db);
  expect(await command({ action: "complete", id: 33, destination: { kind: "backlog" } })).toMatchObject({
    error: "Manage this sprint from its origin board.",
  });
  expect(fixture.issues.get("PLAN-6")?.sprintIds).toEqual([33]);
  expect(await command({ action: "complete", id: 31, destination: { kind: "backlog" } })).toMatchObject({ error: undefined });
  expect(fixture.issues.get("PLAN-1")?.sprintIds).toEqual([30]);
  expect(fixture.issues.get("PLAN-2")?.sprintIds).toEqual([31]);
});
