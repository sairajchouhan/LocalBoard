import { describe, expect, test } from "bun:test";
import { gitHubToken } from "./github-pull-requests";

const GH = "/Users/me/.local/share/mise/installs/gh/bin/gh";

/** A machine where `gh` is installed only where the user's interactive shell puts it, as mise or Homebrew do, and the process runs
 *  with launchd's bare PATH, as the background service does. */
function serviceMachine(shellFinds: string | null) {
  const calls: string[][] = [];
  const exec = async (command: string[]) => {
    calls.push(command);
    const [program, ...args] = command;
    if (program === "gh") return { exitCode: 127, stdout: "" };
    if (args.join(" ") === "-ilc command -v gh")
      return shellFinds ? { exitCode: 0, stdout: `Welcome back\n${shellFinds}\n` } : { exitCode: 1, stdout: "" };
    if (program === GH && args.join(" ") === "auth token --hostname github.com") return { exitCode: 0, stdout: "gho_secret\n" };
    return { exitCode: 127, stdout: "" };
  };
  return { exec, calls };
}

describe("gitHubToken", () => {
  test("the service finds gh through the login shell when gh isn't on its PATH", async () => {
    const { exec, calls } = serviceMachine(GH);
    expect(await gitHubToken({ SHELL: "/bin/zsh" }, exec)).toBe("gho_secret");
    expect(calls.at(-1)).toEqual([GH, "auth", "token", "--hostname", "github.com"]);
  });

  test("no gh anywhere: no token", async () => {
    const { exec } = serviceMachine(null);
    expect(await gitHubToken({}, exec)).toBeUndefined();
  });

  test("GITHUB_TOKEN wins and runs nothing", async () => {
    const { exec, calls } = serviceMachine(GH);
    expect(await gitHubToken({ GITHUB_TOKEN: " ghp_env " }, exec)).toBe("ghp_env");
    expect(calls).toEqual([]);
  });

  test("gh on the PATH is used directly", async () => {
    const calls: string[][] = [];
    const exec = async (command: string[]) => {
      calls.push(command);
      return { exitCode: 0, stdout: command[1] === "auth" ? "gho_path\n" : "gh version 2\n" };
    };
    expect(await gitHubToken({}, exec)).toBe("gho_path");
    expect(calls.some((c) => c.includes("-ilc"))).toBe(false);
  });
});
