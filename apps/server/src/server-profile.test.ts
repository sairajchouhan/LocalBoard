import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openServerProfile } from "./server-profile";

const previous = {
  JIRA_EMAIL: process.env.JIRA_EMAIL,
  JIRA_TOKEN: process.env.JIRA_TOKEN,
  LOCALBOARD_CREDENTIAL_STORE: process.env.LOCALBOARD_CREDENTIAL_STORE,
};

beforeEach(() => {
  delete process.env.JIRA_EMAIL;
  delete process.env.JIRA_TOKEN;
  process.env.LOCALBOARD_CREDENTIAL_STORE = "file";
});

afterEach(() => {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test("a named profile ignores the shell's Jira credentials", async () => {
  process.env.JIRA_EMAIL = "shell@team.com";
  process.env.JIRA_TOKEN = "shell-secret";
  const home = mkdtempSync(join(tmpdir(), "localboard-profile-"));
  try {
    const named = await openServerProfile("personal", home, join(home, "cache"), { NODE_ENV: "production" });
    expect(named.envToken()).toBeUndefined();
    expect(named.defaults()).toMatchObject({ email: "", hasToken: false });

    const defaultProfile = await openServerProfile("default", home, join(home, "cache"), process.env);
    expect(defaultProfile.envToken()).toBe("shell-secret");
    expect(defaultProfile.defaults()).toMatchObject({ email: "shell@team.com", hasToken: true });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
