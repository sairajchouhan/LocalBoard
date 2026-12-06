import { Database } from "bun:sqlite";
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import pkg from "../../package.json";
import { migrateLegacyMacOsRoots, readSavedPort, resolveInstancePaths } from "./env";
import { DEFAULT_PORT, portNumber } from "@/server/config";
import { credentialsLocation } from "@/server/credentials";
import { isValidInstanceName } from "@/server/instance-files";

export const CLI_VERSION = pkg.version;

export type CliCommand = "start" | "status" | "open" | "help" | "version";

export type ParsedCli = {
  command: CliCommand;
  instance: string;
  port?: number;
  home?: string;
  noOpen: boolean;
  desktop?: boolean;
};

type Profile = { id: string; label: string };
type ProbeResult =
  | { status: "running"; port: number; profiles: Profile[] }
  | { status: "other" | "down"; port: number };

const COMMANDS: readonly CliCommand[] = ["start", "status", "open", "help", "version"];

/** Parses CLI arguments for the standalone `localboard` binary. */
export function parseCliArgs(argv: readonly string[]): ParsedCli {
  let command: CliCommand | null = null;
  let instance = "default";
  let port: number | undefined;
  let home: string | undefined;
  let noOpen = false;
  let desktop = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "-h" || arg === "--help") return { command: "help", instance, noOpen };
    if (arg === "-v" || arg === "--version") return { command: "version", instance, noOpen };
    if (arg === "--no-open") {
      noOpen = true;
      continue;
    }
    if (arg === "--desktop") {
      desktop = true;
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
  return { command: command ?? "start", instance, port, home, noOpen, ...(desktop ? { desktop: true } : {}) };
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

function serverURL(port: number) {
  return `http://127.0.0.1:${port}`;
}

/** Identifies this app root to a server and in listener.sqlite, so two roots never attach to each other. */
export const serverIdentity = (appRoot: string) => String(Bun.hash(resolve(appRoot)));

function isProfile(value: unknown): value is Profile {
  return typeof value === "object" && value !== null &&
    "id" in value && typeof value.id === "string" && isValidInstanceName(value.id) &&
    "label" in value && typeof value.label === "string";
}

/** The discovery response identifies the app home independently of any profile's setup or sync state. */
export async function probeServer(port: number, instanceDir: string): Promise<ProbeResult> {
  let response: Response;
  try {
    response = await fetch(`${serverURL(port)}/api/profiles`, {
      redirect: "manual",
      signal: AbortSignal.timeout(1500),
    });
  } catch (error) {
    return { status: error instanceof Error && error.name === "TimeoutError" ? "other" : "down", port };
  }
  const data: unknown = response.ok ? await response.json().catch(() => null) : null;
  if (typeof data === "object" && data !== null &&
    "serverId" in data && data.serverId === serverIdentity(instanceDir) &&
    "profiles" in data && Array.isArray(data.profiles) && data.profiles.every(isProfile)) {
    return { status: "running", port, profiles: data.profiles };
  }
  return { status: "other", port };
}

function profileURL(probe: Extract<ProbeResult, { status: "running" }>, id: string): string {
  if (!probe.profiles.some((profile) => profile.id === id)) {
    const available = probe.profiles.map((profile) => profile.id).join(", ");
    throw new Error(`Profile "${id}" does not exist. Available profiles: ${available || "none"}.`);
  }
  return `${serverURL(probe.port)}${id === "default" ? "" : `/p/${encodeURIComponent(id)}`}`;
}

async function describeProfile(port: number, id: string, url: string): Promise<string> {
  const prefix = id === "default" ? "/api" : `/api/p/${encodeURIComponent(id)}`;
  try {
    const response = await fetch(`${serverURL(port)}${prefix}/client`, {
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

/** The last listener this app root recorded. A database with only the old `user_version` record counts as empty. */
export function listenerPort(db: Database): number | undefined {
  try {
    const row = db
      .query<{ port: number }, []>(
        "SELECT port FROM listener ORDER BY started_at DESC, rowid DESC LIMIT 1",
      )
      .get();
    return portNumber(row?.port);
  } catch {
    return undefined;
  }
}

function recordListener(db: Database, appRoot: string, port: number): void {
  db.exec(
    "CREATE TABLE IF NOT EXISTS listener (port INTEGER NOT NULL, pid INTEGER NOT NULL, server_id TEXT NOT NULL, started_at INTEGER NOT NULL)",
  );
  db.exec("DELETE FROM listener");
  db.query("INSERT INTO listener (port, pid, server_id, started_at) VALUES (?, ?, ?, ?)").run(
    port,
    process.pid,
    serverIdentity(appRoot),
    Date.now(),
  );
}

async function discoverServer(instanceDir: string, port: number, registeredPort: number | undefined) {
  if (registeredPort && registeredPort !== port) {
    const existing = await probeServer(registeredPort, instanceDir);
    if (existing.status === "running") return existing;
  }
  return probeServer(port, instanceDir);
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

export async function startOrDiscover({ paths, port, fallback, profileId, development = false }: {
  paths: ReturnType<typeof resolveInstancePaths>;
  port: number;
  fallback: boolean;
  profileId: string;
  development?: boolean;
}) {
  const root = paths.appRoot;
  mkdirSync(root, { recursive: true });
  using listener = new Database(join(root, "listener.sqlite"));
  // Serialize discovery and binding across browser and desktop launches, even with different port flags.
  listener.exec("PRAGMA busy_timeout = 30000");
  listener.exec("BEGIN IMMEDIATE");

  const existing = await discoverServer(root, port, listenerPort(listener));
  if (existing.status === "running") {
    return { url: profileURL(existing, profileId), started: false };
  }
  if (existing.status === "other" && !fallback) {
    throw new Error(`Port ${port} is already in use by another process. Choose another port with --port.`);
  }

  mkdirSync(paths.cacheDir, { recursive: true });
  process.env.LOCALBOARD_HOME = root;
  process.env.PORT = String(port);
  process.env.NODE_ENV = development ? "development" : "production";
  if (!process.env.JIRA_CACHE) process.env.JIRA_CACHE = paths.cacheFile;
  if (!process.env.JIRA_TRIPS) process.env.JIRA_TRIPS = paths.tripsFile;

  const { startServer } = await import("../server/start");
  const server = await startServer({ port, fallback });
  try {
    const probe = await probeServer(server.port ?? port, root);
    if (probe.status !== "running") throw new Error(`Could not verify the LocalBoard server at ${server.url.origin}.`);
    const url = profileURL(probe, profileId);
    recordListener(listener, root, probe.port);
    listener.exec("COMMIT");
    return { url, started: true };
  } catch (error) {
    await server.stop(true);
    throw error;
  }
}

async function main() {
  const parsed = parseCliArgs(process.argv.slice(2));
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
    const { url, started } = await startOrDiscover({ paths, port, fallback, profileId: parsed.instance });
    if (started) {
      console.log(`Config: ${paths.instanceDir}`);
      console.log(`Cache:  ${paths.cacheDir}`);
    } else {
      console.log(`localboard is already running on ${url}`);
    }
    if (parsed.desktop) console.log(`LOCALBOARD_READY ${url}`);
    if (!parsed.noOpen) openBrowser(url);
    return;
  }

  const listenerPath = join(paths.appRoot, "listener.sqlite");
  using listener = existsSync(listenerPath) ? new Database(listenerPath, { readonly: true }) : undefined;
  const existing = await discoverServer(paths.appRoot, port, listener && listenerPort(listener));
  const url = existing.status === "running" ? profileURL(existing, parsed.instance) : serverURL(port);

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
    console.log(`Credentials: ${credentialsLocation(paths.instanceDir)}`);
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
