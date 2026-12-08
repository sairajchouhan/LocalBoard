// Adapted from pingdotgg/t3code@2306a1f2 apps/desktop/src/app/DesktopCliShim.ts and app/DesktopCliCommand.ts
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { accessSync, constants, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { dirname, join } from "node:path";

export const CLI_SHIM_MARKER = "Written by LocalBoard: runs the desktop app's bundled localboard CLI.";
const COMMAND = "localboard";
const MOVED = "LocalBoard has moved or been removed. Open the app once to update this command.";
const MAX_SHIM_BYTES = 16_384;

const shellWord = (value: string) => `'${value.replaceAll("'", `'"'"'`)}'`;

/**
 * The desktop's `localboard` launcher: it runs the Bun-compiled CLI bundled beside the app (T3 runs its server CLI with
 * Electron's Node instead). The app home is embedded only when the desktop itself runs on an explicit one, since an
 * explicit LOCALBOARD_HOME also moves the cache root; `sudo` clears the environment, so it must be in the file.
 */
export function renderCliShim(input: { executable: string; home?: string }): string {
  return [
    "#!/bin/sh",
    `# ${CLI_SHIM_MARKER}`,
    `app=${shellWord(input.executable)}`,
    'if [ ! -x "$app" ]; then',
    `  echo "${MOVED}" >&2`,
    "  exit 127",
    "fi",
    ...(input.home ? [`home=${shellWord(input.home)}`, 'export LOCALBOARD_HOME="${LOCALBOARD_HOME:-$home}"'] : []),
    'exec "$app" "$@"',
    "",
  ].join("\n");
}

export type CliCommandState = {
  installedPath: string | null;
  onPath: boolean;
  launcherPath: string | null;
  shadowedBy?: string;
};

export type CliCommandEnvironment = {
  /** The user's home (the bin folders go under it). */
  homeDir: string;
  /** The app root; its `bin/localboard` is the launcher the user's link points at. */
  appRoot: string;
  /** Electron user data: the first-launch marker lives here. */
  stateDir: string;
  /** The bundled CLI executable. */
  executable: string;
  /** Embedded in the launcher only when the app runs on an explicit home. */
  explicitHome?: string;
  /** The live PATH (patched by login-shell discovery). */
  path: () => string | undefined;
  log: (message: string) => void;
};

const userCandidates = (home: string) => [join(home, ".local", "bin"), join(home, "bin")];
const pathEntries = (value: string | undefined) => (value ?? "").split(":").filter(Boolean).map((entry) => entry.replace(/\/+$/, "") || "/");

function exists(path: string) {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

function readLink(path: string): string | undefined {
  try {
    return readlinkSync(path);
  } catch {
    return undefined;
  }
}

function hasMarker(path: string): boolean {
  try {
    const info = statSync(path);
    if (!info.isFile() || info.size > MAX_SHIM_BYTES) return false;
    return readFileSync(path, "utf8").includes(CLI_SHIM_MARKER);
  } catch {
    return false;
  }
}

function isExecutableFile(path: string) {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function writable(directory: string) {
  try {
    accessSync(directory, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

export function createCliCommand(env: CliCommandEnvironment) {
  const launcher = join(env.appRoot, "bin", COMMAND);
  const firstLaunchMarker = join(env.stateDir, "cli-command-first-launch");
  // Read before this launch writes either: an app that ran before left its launcher or window state, and its user may
  // have removed the command or chosen another one, so only a fresh install gets it automatically.
  const freshInstall = !exists(launcher) && !exists(join(env.stateDir, "window-state.json"));

  /** A link (anywhere) to a launcher this app wrote; another LocalBoard home's link is marked too. */
  const isOurLink = (link: string) => readLink(link) !== undefined && hasMarker(link);
  const leadsHere = (link: string) => readLink(link) === launcher;
  const runsOurLauncher = (candidate: string) => {
    try {
      return realpathSync(candidate) === realpathSync(launcher) && hasMarker(candidate);
    } catch {
      return false;
    }
  };
  const firstOnPath = () => {
    for (const directory of pathEntries(env.path())) {
      const candidate = join(directory, COMMAND);
      if (isExecutableFile(candidate)) return candidate;
    }
    return undefined;
  };
  const foreignFirstOnPath = () => {
    const first = firstOnPath();
    return first && !runsOurLauncher(first) ? first : undefined;
  };
  const installedAt = () => userCandidates(env.homeDir).map((dir) => join(dir, COMMAND)).find(isOurLink);

  const state = (): CliCommandState => {
    const found = installedAt();
    const installed = found && leadsHere(found) ? found : null;
    const shadowedBy = foreignFirstOnPath();
    const first = firstOnPath();
    return {
      installedPath: installed,
      onPath: first !== undefined && runsOurLauncher(first),
      launcherPath: exists(launcher) ? launcher : null,
      ...(shadowedBy && shadowedBy !== found ? { shadowedBy } : {}),
    };
  };

  /** Writes or refreshes the launcher (the app may have moved); never replaces a file the app did not write. */
  const ensureLauncher = () => {
    const content = renderCliShim({ executable: env.executable, home: env.explicitHome });
    let existing: string | undefined;
    try {
      existing = readFileSync(launcher, "utf8");
    } catch {}
    if (existing !== undefined && !existing.includes(CLI_SHIM_MARKER)) {
      throw new Error(`Leaving ${launcher} alone: LocalBoard did not write it.`);
    }
    if (existing === content) return;
    mkdirSync(dirname(launcher), { recursive: true });
    const staging = `${launcher}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
    writeFileSync(staging, content, { mode: 0o755 });
    renameSync(staging, launcher);
  };

  const install = (): CliCommandState => {
    ensureLauncher();
    const replaced = installedAt();
    if (replaced && leadsHere(replaced)) return state();
    const shadowedBy = foreignFirstOnPath();
    if (shadowedBy && shadowedBy !== replaced) {
      throw new Error(`Another localboard at ${shadowedBy} runs first in a new terminal. Remove it, or run ${launcher} directly.`);
    }
    // An old link of ours is updated where it is, so a command that works now keeps working.
    const onPath = pathEntries(env.path());
    const candidates = userCandidates(env.homeDir);
    for (const directory of new Set([
      ...(replaced ? [dirname(replaced)] : []),
      ...candidates.filter((candidate) => onPath.includes(candidate)),
      ...candidates.filter((candidate) => !onPath.includes(candidate)),
    ])) {
      if (exists(directory) ? !writable(directory) : !tryMkdir(directory)) continue;
      const link = join(directory, COMMAND);
      try {
        if (link === replaced) {
          const staging = `${link}.${randomBytes(4).toString("hex")}.tmp`;
          symlinkSync(launcher, staging);
          try {
            renameSync(staging, link);
          } catch (error) {
            rmSync(staging, { force: true });
            throw error;
          }
        } else {
          // Anything already at `link` makes symlink fail, so it stays.
          symlinkSync(launcher, link);
        }
      } catch {
        continue;
      }
      if (replaced && replaced !== link) rmSync(replaced, { force: true });
      return state();
    }
    throw new Error(`Another localboard command is already in ~/.local/bin and ~/bin, or neither is writable. Run ${launcher} directly.`);
  };

  /** Removes this app's links and remembers it, so a later first-launch never brings the command back. */
  const uninstall = (): CliCommandState => {
    writeFileSync(firstLaunchMarker, "");
    for (const directory of userCandidates(env.homeDir)) {
      const link = join(directory, COMMAND);
      if (isOurLink(link)) rmSync(link, { force: true });
    }
    return state();
  };

  /** Installs the command on a fresh install's first launch; a removal, or any other `localboard`, sticks. */
  const installOnFirstLaunch = (): string => {
    if (exists(firstLaunchMarker)) return "already handled";
    // Mark first so a failed or removed install is never retried behind the user's back.
    mkdirSync(env.stateDir, { recursive: true });
    writeFileSync(firstLaunchMarker, "");
    if (!freshInstall) return "left to the user on an existing install";
    const existing = installedAt();
    if (existing && !leadsHere(existing)) return `left another LocalBoard home's command at ${existing}`;
    for (const directory of userCandidates(env.homeDir)) {
      const other = join(directory, COMMAND);
      if (exists(other) && !isOurLink(other)) return `left the existing command at ${other}`;
    }
    const result = install();
    return `installed at ${result.installedPath}${result.onPath ? "" : " (not on PATH)"}`;
  };

  return { launcher, state, install, uninstall, installOnFirstLaunch, ensureLauncher };
}

function tryMkdir(directory: string) {
  try {
    mkdirSync(directory, { recursive: true });
    return true;
  } catch {
    return false;
  }
}

const PATH_FENCE = "__LOCALBOARD_PATH__";

/**
 * Reads PATH from the user's login shell, which an app opened from Finder or the Dock does not inherit (T3
 * DesktopShellEnvironment). Resolves undefined when the shell fails or takes too long.
 */
export function readLoginShellPath(options: { shell?: string; timeoutMs?: number; env?: NodeJS.ProcessEnv } = {}): Promise<string | undefined> {
  let shell = options.shell?.trim();
  if (!shell) {
    try {
      shell = userInfo().shell?.trim() || undefined;
    } catch {}
  }
  shell ||= process.platform === "darwin" ? "/bin/zsh" : "/bin/sh";
  const name = shell.split("/").pop() ?? "";
  const script = name === "fish" || name.startsWith("nu")
    ? `printf '%s' '${PATH_FENCE}'; printenv PATH; printf '%s' '${PATH_FENCE}'`
    : `printf '%s%s%s' '${PATH_FENCE}' "$PATH" '${PATH_FENCE}'`;
  return new Promise((resolve) => {
    execFile(shell, ["-ilc", script], { timeout: options.timeoutMs ?? 5_000, env: options.env ?? process.env, encoding: "utf8", maxBuffer: 1 << 20 }, (error, stdout) => {
      if (error) return resolve(undefined);
      const match = new RegExp(`${PATH_FENCE}([^\\n]*?)\\n?${PATH_FENCE}`).exec(stdout);
      resolve(match?.[1]?.trim() || undefined);
    });
  });
}

/** The login shell's entries first, then any inherited entry it lacks. */
export function mergePath(preferred: string | undefined, inherited: string | undefined): string | undefined {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const value of [preferred, inherited]) {
    for (const entry of (value ?? "").split(":")) {
      const trimmed = entry.trim();
      // Relative entries would follow the working directory.
      if (!trimmed.startsWith("/") || seen.has(trimmed)) continue;
      seen.add(trimmed);
      merged.push(trimmed);
    }
  }
  return merged.length ? merged.join(":") : undefined;
}
