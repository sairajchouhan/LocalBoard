// Adapted from pingdotgg/t3code@2306a1f2 apps/server/src/cli/service.ts and apps/server/src/serviceLauncher.ts (macOS launchd only)
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/**
 * The optional background service: a launchd user agent that runs a pinned runtime version's `localboard serve`.
 * It names the versioned executable, not the launcher, so a KeepAlive respawn after a declined restart keeps the
 * running version. launchd re-reads the plist only at bootstrap, so rewriting it is the "update later" path.
 * Linux (systemd) and Windows (Task Scheduler) are not implemented yet.
 */
const LABEL = "com.localboard.service";
const TEST_LAUNCHCTL_ENV = "LOCALBOARD_TEST_LAUNCHCTL";
// Release builds compile the test seam out; a test or source build fails closed without the fake.
const testSeamAllowed = process.env.LOCALBOARD_BUILD_FLAVOR !== "release";

export type ServiceDefinition = {
  label: string;
  executable: string;
  /** Embedded only for an explicit app home; a default install resolves its roots the usual way. */
  appHome?: string;
  logFile: string;
};

/** One label per app root: the default root keeps the plain label, an explicit home gets a hashed suffix. */
export function serviceLabel(explicitHomeId?: string): string {
  return explicitHomeId ? `${LABEL}.${createHash("sha256").update(explicitHomeId).digest("hex").slice(0, 12)}` : LABEL;
}

export function servicePlistPath(label: string, homeDir: string = homedir()): string {
  return join(homeDir, "Library", "LaunchAgents", `${label}.plist`);
}

const xml = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");

export function renderServicePlist(definition: ServiceDefinition): string {
  const string = (value: string) => `<string>${xml(value)}</string>`;
  const environment: Array<[string, string]> = [["PATH", "/usr/bin:/bin:/usr/sbin:/sbin"]];
  if (definition.appHome) environment.push(["LOCALBOARD_HOME", definition.appHome]);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    `  <key>Label</key>${string(definition.label)}`,
    "  <key>ProgramArguments</key>",
    "  <array>",
    `    ${string(definition.executable)}`,
    `    ${string("serve")}`,
    "  </array>",
    "  <key>EnvironmentVariables</key>",
    "  <dict>",
    ...environment.map(([key, value]) => `    <key>${xml(key)}</key>${string(value)}`),
    "  </dict>",
    "  <key>RunAtLoad</key><true/>",
    // A clean exit (another server already owns the root) is not restarted; a crash is.
    "  <key>KeepAlive</key>",
    "  <dict><key>SuccessfulExit</key><false/></dict>",
    "  <key>ProcessType</key><string>Background</string>",
    `  <key>StandardOutPath</key>${string(definition.logFile)}`,
    `  <key>StandardErrorPath</key>${string(definition.logFile)}`,
    "</dict>",
    "</plist>",
    "",
  ].join("\n");
}

/** The executable a plist runs (the first ProgramArguments string), for status, update and prune. */
export function plistExecutable(plist: string): string | undefined {
  const raw = /<key>ProgramArguments<\/key>\s*<array>\s*<string>([^<]*)<\/string>/.exec(plist)?.[1];
  return raw?.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&apos;", "'").replaceAll("&amp;", "&");
}

export type ServiceStatus = { installed: boolean; running: boolean; pid?: number; program?: string; plistProgram?: string };

export type ServiceController = {
  status(label: string): ServiceStatus;
  install(definition: ServiceDefinition, options: { start: boolean }): void;
  restart(label: string): void;
  uninstall(label: string): void;
};

function launchctlPath(env: Record<string, string | undefined>): string {
  const fake = env[TEST_LAUNCHCTL_ENV]?.trim();
  if (testSeamAllowed) {
    if (!fake) throw new Error(`This LocalBoard build only manages a background service through ${TEST_LAUNCHCTL_ENV}.`);
    return fake;
  }
  return "/bin/launchctl";
}

export function launchdController(options: { homeDir?: string; env?: Record<string, string | undefined> } = {}): ServiceController {
  if (process.platform !== "darwin") throw new Error("`localboard service` supports macOS only for now.");
  const env = options.env ?? process.env;
  const homeDir = options.homeDir ?? homedir();
  const uid = process.getuid?.() ?? 0;
  const domain = `gui/${uid}`;
  const launchctl = (...args: string[]) => {
    const child = Bun.spawnSync([launchctlPath(env), ...args], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    return { code: child.exitCode ?? 1, stdout: child.stdout.toString(), stderr: child.stderr.toString() };
  };
  const plistFor = (label: string) => servicePlistPath(label, homeDir);
  const bootstrap = (label: string) => {
    const result = launchctl("bootstrap", domain, plistFor(label));
    if (result.code !== 0) throw new Error(`launchctl could not start ${label}: ${result.stderr.trim() || `exit ${result.code}`}`);
  };
  // launchd may still be stopping the old process when bootout returns; a new `serve` that met the dying owner would
  // attach to it and exit cleanly, which KeepAlive never restarts. Wait until the job is gone.
  const bootout = (label: string) => {
    if (launchctl("bootout", `${domain}/${label}`).code !== 0) return;
    for (let i = 0; i < 100 && launchctl("print", `${domain}/${label}`).code === 0; i++) Bun.sleepSync(100);
  };

  return {
    status(label) {
      const plistPath = plistFor(label);
      const installed = existsSync(plistPath);
      const plistProgram = installed ? plistExecutable(readFileSync(plistPath, "utf8")) : undefined;
      const printed = launchctl("print", `${domain}/${label}`);
      if (printed.code !== 0) return { installed, running: false, plistProgram };
      const pid = Number(/^\s*pid = (\d+)\s*$/m.exec(printed.stdout)?.[1]) || undefined;
      const program = /^\s*program = (.+?)\s*$/m.exec(printed.stdout)?.[1];
      return { installed, running: pid !== undefined, pid, program, plistProgram };
    },
    install(definition, { start }) {
      const plistPath = plistFor(definition.label);
      mkdirSync(dirname(plistPath), { recursive: true });
      mkdirSync(dirname(definition.logFile), { recursive: true });
      const staging = `${plistPath}.${randomBytes(4).toString("hex")}.tmp`;
      writeFileSync(staging, renderServicePlist(definition), { mode: 0o644 });
      renameSync(staging, plistPath);
      if (!start) return;
      bootout(definition.label);
      bootstrap(definition.label);
    },
    restart(label) {
      bootout(label);
      bootstrap(label);
    },
    uninstall(label) {
      bootout(label);
      rmSync(plistFor(label), { force: true });
    },
  };
}
