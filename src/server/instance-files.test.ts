import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { credentialsPath, isValidInstanceName, repoInstanceHome } from "./instance-files";

describe("instance-files", () => {
  test("validates instance names and resolves repo instance homes", () => {
    expect(isValidInstanceName("work")).toBe(true);
    expect(isValidInstanceName("team_1.dev-2")).toBe(true);
    expect(isValidInstanceName("..")).toBe(false);
    expect(isValidInstanceName(".hidden")).toBe(false);
    expect(isValidInstanceName("bad name")).toBe(false);

    expect(repoInstanceHome("/repo", "personal")).toBe("/repo/instances/personal");
    expect(repoInstanceHome("/repo", "./custom/dir")).toBe(resolve("./custom/dir"));
    expect(() => repoInstanceHome("/repo", "..")).toThrow(/isn't an instance name/);
  });

  test("prefers credentials.env, falls back to existing legacy .env, and defaults new instances to credentials.env", () => {
    const dir = mkdtempSync(join(tmpdir(), "better-jira-instance-files-"));
    try {
      expect(credentialsPath(dir)).toBe(join(dir, "credentials.env"));
      writeFileSync(join(dir, ".env"), "JIRA_TOKEN=legacy\n");
      expect(credentialsPath(dir)).toBe(join(dir, ".env"));
      writeFileSync(join(dir, "credentials.env"), "JIRA_TOKEN=preferred\n");
      expect(credentialsPath(dir)).toBe(join(dir, "credentials.env"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
