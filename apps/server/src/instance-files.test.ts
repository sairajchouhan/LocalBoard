import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { isValidInstanceName, profileDirectories, repoInstanceHome } from "./instance-files";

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

  test("puts the default profile at the app root and others under profiles/<id>", () => {
    expect(profileDirectories("/data", "/cache", "default")).toEqual({ dataDir: "/data", cacheDir: "/cache" });
    expect(profileDirectories("/data", "/cache", "personal")).toEqual({
      dataDir: "/data/profiles/personal",
      cacheDir: "/cache/profiles/personal",
    });
  });
});
