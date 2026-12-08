import { DESKTOP_BOOTSTRAP_FD } from "@localboard/contracts/desktop-bootstrap";
import { migrateLegacyMacOsRoots, readSavedPort, resolveInstancePaths } from "./env";
import { DEFAULT_PORT, portNumber } from "../config";
import { credentialProfileKey, credentialsLocation } from "../credentials";
import { legacyKeyStoreLabel } from "../legacy-credentials";
import { isValidInstanceName } from "../instance-files";
import { canonicalOrigin } from "../canonical-origin";
import { discoverServer, profileURL, startOrDiscover } from "../launcher";
import { SERVER_VERSION } from "../version";

export const CLI_VERSION = SERVER_VERSION;

export type CliCommand = "start" | "status" | "open" | "help" | "version";

export type ParsedCli = {
  command: CliCommand;
  instance: string;
  port?: number;
  home?: string;
  noOpen: boolean;
};

const COMMANDS: readonly CliCommand[] = ["start", "status", "open", "help", "version"];

/** Parses CLI arguments for the standalone `localboard` binary. */
export function parseCliArgs(argv: readonly string[]): ParsedCli {
  let command: CliCommand | null = null;
  let instance = "default";
  let port: number | undefined;
  let home: string | undefined;
  let noOpen = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "-h" || arg === "--help") return { command: "help", instance, noOpen };
    if (arg === "-v" || arg === "--version") return { command: "version", instance, noOpen };
    if (arg === "--no-open") {
      noOpen = true;
      continue;
    }
    if (arg === "-i" || arg === "--instance") {
      const value = argv[++i];
      if (!value) throw new Error("--instance requires a name.");
      instance = value;
      continue;
    }
    if (arg.startsWith("--instance=")) {
      instance = arg.slice("--instance=".length);
      continue;
    }
    if (arg === "-p" || arg === "--port" || arg.startsWith("--port=")) {
      const raw = arg.startsWith("--port=") ? arg.slice("--port=".length) : argv[++i];
      port = portNumber(Number(raw));
      if (port === undefined) throw new Error("--port must be a number between 1 and 65535.");
      continue;
    }
    if (arg === "--home") {
      const value = argv[++i];
      if (!value) throw new Error("--home requires a directory path.");
      home = value;
      continue;
    }
    if (arg.startsWith("--home=")) {
      home = arg.slice("--home=".length);
      continue;
    }
    if (!arg.startsWith("-") && !command) {
      command = COMMANDS.find((name) => name === arg) ?? null;
      if (!command) {
        throw new Error(`Unknown command "${arg}". Run "localboard --help" for usage.`);
      }
      continue;
    }
    throw new Error(`Unknown option "${arg}". Run "localboard --help" for usage.`);
  }

  instance = instance.trim() || "default";
  if (!isValidInstanceName(instance)) {
    throw new Error(`Invalid profile ID "${instance}": use letters, digits, ".", "-" and "_".`);
  }
  return { command: command ?? "start", instance, port, home, noOpen };
}

function usage(): string {
  return `localboard v${CLI_VERSION} — Linear-speed UI for Jira Cloud

Usage:
  localboard [command] [options]

Commands:
  start       Start localboard and open it in your browser (default)
  status      Show whether localboard is running and where its config lives
  open        Open localboard in your default browser

Options:
  -i, --instance <id>     Open an existing profile (default: default)
  -p, --port <port>       Local port for a new listener (default: ${DEFAULT_PORT})
  --home <dir>            Use an explicit app home
  --no-open               Do not open the browser automatically
  -v, --version           Print version
  -h, --help              Show this help
`;
}

/** A port the user pinned: it wins exactly and never walks the fallback window. */
function explicitPort(parsed: ParsedCli): number | undefined {
  return parsed.port ?? portNumber(Number(process.env.PORT));
}

function resolvePort(parsed: ParsedCli, instanceDir: string): number {
  return explicitPort(parsed) ?? readSavedPort(instanceDir) ?? DEFAULT_PORT;
}

async function describeProfile(port: number, id: string, url: string): Promise<string> {
  const prefix = id === "default" ? "/api" : `/api/p/${encodeURIComponent(id)}`;
  try {
    const response = await fetch(`${canonicalOrigin(port)}${prefix}/client`, {
      redirect: "manual",
      signal: AbortSignal.timeout(1500),
    });
    if (response.ok) {
      const data: unknown = await response.json();
      if (typeof data === "object" && data !== null) {
        if ("needsSetup" in data && data.needsSetup === true) {
          return `running (waiting for browser setup at ${url})`;
        }
        const site = "site" in data && typeof data.site === "string" ? URL.parse(data.site) : null;
        const user = "user" in data ? data.user : null;
        const name = typeof user === "object" && user !== null && "name" in user && typeof user.name === "string"
          ? user.name
          : "";
        return `running${site ? ` (${site.host})` : ""}${name ? ` as ${name}` : ""}`;
      }
    }
  } catch {}
  return "running (profile unavailable)";
}

function openBrowser(url: string) {
  const cmd =
    process.platform === "darwin"
      ? ["open", url]
      : process.platform === "linux"
        ? ["xdg-open", url]
        : null;
  if (!cmd) return;
  try {
    Bun.spawn(cmd, { stdout: "ignore", stderr: "ignore" }).unref();
  } catch {}
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === "--bootstrap-fd") {
    if (args.length !== 2 || args[1] !== String(DESKTOP_BOOTSTRAP_FD)) throw new Error("Invalid desktop bootstrap descriptor.");
    const { runDesktopSidecar } = await import("../desktop-sidecar");
    return runDesktopSidecar();
  }
  const parsed = parseCliArgs(args);
  if (parsed.command === "help") {
    console.log(usage());
    return;
  }
  if (parsed.command === "version") {
    console.log(`localboard v${CLI_VERSION}`);
    return;
  }

  if (!parsed.home && !process.env.LOCALBOARD_HOME) migrateLegacyMacOsRoots();
  const paths = resolveInstancePaths({ instance: parsed.instance, home: parsed.home });
  const port = resolvePort(parsed, paths.appRoot);

  if (parsed.command === "start") {
    const fallback = explicitPort(parsed) === undefined;
    const { url, kind } = await startOrDiscover({ paths, port, fallback, profileId: parsed.instance });
    if (kind === "owned") {
      console.log(`Config: ${paths.instanceDir}`);
      console.log(`Cache:  ${paths.cacheDir}`);
    } else {
      console.log(`localboard is already running on ${url}`);
    }
    if (!parsed.noOpen) openBrowser(url);
    return;
  }

  const existing = await discoverServer(paths.appRoot, port);
  const url = existing.status === "running" ? profileURL(existing, parsed.instance) : canonicalOrigin(port);

  if (parsed.command === "open") {
    if (existing.status === "other") {
      throw new Error(`Port ${port} is already in use by another process.`);
    }
    if (existing.status === "down") {
      throw new Error(`localboard is not running on ${url}. Start it with: localboard`);
    }
    openBrowser(url);
    console.log(`Opened ${url}`);
    return;
  }

  console.log(`Profile:     ${parsed.instance}`);
  console.log(`URL:         ${url}`);
  console.log(`App home:    ${paths.instanceDir}`);
  if (parsed.instance === "default") {
    console.log(`Cache dir:   ${paths.cacheDir}`);
    console.log(`Credentials: ${credentialsLocation(credentialProfileKey(paths.instanceDir))}`);
    console.log(`Old tokens:  ${legacyKeyStoreLabel()}`);
  }
  const status = existing.status === "running"
    ? await describeProfile(existing.port, parsed.instance, url)
    : existing.status === "other" ? `port ${port} is held by another process` : "stopped";
  console.log(`Status:      ${status}`);
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
