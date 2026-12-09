import { describe, expect, test } from "bun:test";
import {
  boardProject,
  configuration,
  DEFAULT_PORT,
  instancePort,
  portCandidates,
  savedInstancePort,
  withAddedBoard,
  withoutAddedBoard,
  type LocalSettings,
} from "./config";

const ENV = {
  JIRA_URL: "https://team.atlassian.net",
  JIRA_EMAIL: "dev@team.com",
  JIRA_TOKEN: "secret",
  JIRA_BOARDS: "10,20",
};

describe("board add/remove persistence in LocalSettings", () => {
  test("removing a board hides setup/env boards and re-adding brings them back", () => {
    const site = "https://team.atlassian.net";
    let local: LocalSettings = { site, boards: [10, 20] };

    // Remove board 10 (configured in both env JIRA_BOARDS and settings.boards).
    local = withoutAddedBoard(local, site, 10);
    expect(local.boards).toEqual([20]);
    expect(local.removedBoards?.[site]).toEqual([10]);
    expect(configuration(ENV, local).boards).toEqual([20]);

    // Add board 30 from the app.
    local = withAddedBoard(local, site, 30);
    expect(configuration(ENV, local).boards).toEqual([20, 30]);

    // Re-add board 10: clears it from removedBoards and puts it back.
    local = withAddedBoard(local, site, 10);
    expect(local.removedBoards?.[site]).toEqual([]);
    expect(configuration(ENV, local).boards).toEqual([10, 20, 30]);
  });

  test("removing every board leaves configuration throwing a clear error", () => {
    const site = "https://team.atlassian.net";
    let local: LocalSettings = { site, boards: [10] };
    local = withoutAddedBoard(local, site, 10);
    expect(() => configuration({ ...ENV, JIRA_BOARDS: "10" }, local)).toThrow(/No Jira boards are chosen/);
  });
});

test("repo configuration uses the environment port, then a port saved for the same site", () => {
  const local = { site: ENV.JIRA_URL, port: 3456 };
  expect(configuration({ ...ENV, PORT: "65535" }, local).port).toBe(65535);
  expect(configuration(ENV, local).port).toBe(3456);
  expect(configuration({ ...ENV, JIRA_URL: "https://another.atlassian.net" }, local).port).toBe(4747);
  expect(() => configuration({ ...ENV, PORT: "65536" }, local)).toThrow("PORT must be between 1 and 65535.");
  expect(() => configuration({ ...ENV, PORT: "5.5" }, local)).toThrow("PORT must be between 1 and 65535.");
});

test("the default and fallback window are fixed, and the old 3000 default is stale", () => {
  expect(DEFAULT_PORT).toBe(4747);
  expect(portCandidates()).toEqual([4747, 4748, 4749, 4750, 4751, 4752, 4753, 4754, 4755, 4756]);
  expect(portCandidates(4752)).toEqual([4752, 4753, 4754, 4755, 4756, 4757, 4758, 4759, 4760, 4761]);
  expect(instancePort(undefined, undefined)).toBe(4747);
  expect(instancePort(undefined, 3000)).toBe(4747);
  expect(instancePort(undefined, 4750)).toBe(4750);
  expect(instancePort("4751", 4750)).toBe(4751);
  expect(savedInstancePort(3000)).toBeUndefined();
  expect(savedInstancePort("3052")).toBeUndefined();
  expect(savedInstancePort(3052)).toBe(3052);
});

describe("boardProject", () => {
  const location = { type: "project", key: "KAN", name: "Kanban" };
  test("keeps the project's avatar from the board's avatarURI, as the space's icon", () => {
    const avatar = "https://team.atlassian.net/rest/api/2/universal_avatar/view/type/project/avatar/10400?size=small";
    expect(boardProject(location, avatar)).toEqual({ key: "KAN", name: "Kanban", avatar });
  });
  test("stores null when Jira gives no avatar or a non-URL, so the sync doesn't ask again", () => {
    expect(boardProject(location)).toEqual({ key: "KAN", name: "Kanban", avatar: null });
    expect(boardProject(location, "javascript:alert(1)")?.avatar).toBeNull();
  });
  test("a board kept in a user's space has no project", () => {
    expect(boardProject({ type: "user", key: "me" }, "https://x.test/a.png")).toBeNull();
  });
});
