// Adapted from pingdotgg/t3code@2306a1f2 apps/server/src/cli/update.ts, cli/uninstall.ts and cli/service.ts
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  compareVersions,
  ownsLauncher,
  pruneVersions,
  recordedLaunchers,
  releaseFeed,
  runtimeLayout,
  runtimeOfExecutable,
  stageRelease,
  versionOfExecutable,
  writeLauncher,
  type RuntimeLayout,
} from "./runtime";
import { launchdController, serviceLabel, type ServiceController, type ServiceDefinition } from "./service";

export type ManageContext = {
  appRoot: string;
  /** Set when the app home was chosen explicitly (--home or LOCALBOARD_HOME); it is then embedded in the service. */
  explicitHome?: string;
  currentVersion: string;
  executable: string;
  assumeYes: boolean;
  allowDowngrade?: boolean;
  log: (line: string) => void;
  /** Asks a yes/no question on a terminal; undefined when there is none to ask on. */
  confirm: (question: string) => boolean | undefined;
  controller?: () => ServiceController;
};

const NOT_INSTALLED = "This localboard is not an installed runtime (it comes with the desktop app, a source checkout, or an older installer). Install the CLI with install.sh to use update, or update the desktop app.";

function installedRuntime(ctx: ManageContext) {
  const runtime = runtimeOfExecutable(ctx.executable);
  if (!runtime) throw new Error(NOT_INSTALLED);
  return runtime;
}

function definitionFor(ctx: ManageContext, layout: RuntimeLayout, executable: string): ServiceDefinition {
  const label = serviceLabel(ctx.explicitHome);
  return {
    label,
    executable,
    appHome: ctx.explicitHome,
    logFile: join(layout.runtimeDir, "service.log"),
  };
}

const serviceController = (ctx: ManageContext) => (ctx.controller ?? (() => launchdController()))();
const serviceSupported = () => process.platform === "darwin";

/**
 * `localboard update [version]`: stages the release, repoints every launcher of this runtime, and points an installed
 * service at it; the service restarts only on a yes (or --yes), so a declined restart leaves the old one running.
 */
export async function updateCommand(ctx: ManageContext, requested?: string): Promise<void> {
  const { layout, version: running } = installedRuntime(ctx);
  const feed = releaseFeed();
  const staged = await stageRelease({ layout, feed, version: requested, onStep: ctx.log });
  const direction = compareVersions(staged.version, ctx.currentVersion);
  if (direction < 0 && !ctx.allowDowngrade) {
    throw new Error(`v${staged.version} is older than v${ctx.currentVersion}; pass --allow-downgrade to switch to it.`);
  }

  const launchers = recordedLaunchers(layout).filter((launcher) => ownsLauncher(layout, launcher));
  for (const launcher of launchers) writeLauncher(launcher, staged.executable);
  if (direction === 0) ctx.log(`localboard v${staged.version} is already installed.`);
  else ctx.log(`Installed localboard v${staged.version}${launchers.length ? ` (${launchers.join(", ")})` : ""}.`);

  const keep = new Set([staged.version, running]);
  if (serviceSupported()) {
    const controller = serviceController(ctx);
    const label = serviceLabel(ctx.explicitHome);
    const status = controller.status(label);
    if (status.installed) {
      for (const program of [status.program, status.plistProgram]) {
        const version = program && versionOfExecutable(layout.versionsDir, program);
        if (version) keep.add(version);
      }
      const runningVersion = status.program ? versionOfExecutable(layout.versionsDir, status.program) : undefined;
      const needsRestart = status.running && runningVersion !== staged.version;
      let restart = false;
      if (needsRestart) {
        if (ctx.assumeYes) restart = true;
        else {
          const answer = ctx.confirm(`The background service is running v${runningVersion ?? "?"}. Restart it on v${staged.version} now?`);
          if (answer === undefined) ctx.log("  Not a terminal, so the background service keeps running its current version. Rerun with --yes to restart it now, or run `localboard service restart` later.");
          restart = answer === true;
        }
      }
      controller.install(definitionFor(ctx, layout, staged.executable), { start: restart });
      if (restart) ctx.log(`  Background service restarted on v${staged.version}.`);
      else if (needsRestart) ctx.log(`  Background service still running v${runningVersion ?? "?"}. Run \`localboard service restart\` when you are ready to switch it to v${staged.version}.`);
    }
  }
  const pruned = pruneVersions(layout, keep);
  if (pruned.length) ctx.log(`Removed old versions: ${pruned.join(", ")}.`);
}

/** `localboard uninstall`: the service, this runtime's launchers and downloads go; profiles, settings and caches stay. */
export function uninstallCommand(ctx: ManageContext): void {
  const runtime = runtimeOfExecutable(ctx.executable);
  const layout = runtime?.layout ?? runtimeLayout(join(ctx.appRoot, "runtime"));
  const launchers = recordedLaunchers(layout).filter((launcher) => ownsLauncher(layout, launcher));
  const controller = serviceSupported() ? serviceController(ctx) : undefined;
  const label = serviceLabel(ctx.explicitHome);
  const service = controller?.status(label).installed ? label : undefined;
  const plan = [
    ...(service ? [`the background service ${service}`] : []),
    ...launchers.map((launcher) => launcher),
    ...(existsSync(layout.runtimeDir) ? [layout.runtimeDir] : []),
  ];
  if (!plan.length) {
    ctx.log("Nothing to remove: no installed localboard runtime or service for this app home.");
    return;
  }
  if (!ctx.assumeYes) {
    const answer = ctx.confirm(`Remove ${plan.join(", ")}? Your profiles and settings in ${ctx.appRoot} stay.`);
    if (answer === undefined) throw new Error("Not a terminal; rerun with --yes to uninstall.");
    if (!answer) {
      ctx.log("Nothing was removed.");
      return;
    }
  }
  if (service) controller!.uninstall(service);
  for (const launcher of launchers) rmSync(launcher, { force: true });
  rmSync(layout.runtimeDir, { recursive: true, force: true });
  ctx.log(`Removed ${plan.join(", ")}.`);
  ctx.log(`Kept your profiles and settings in ${ctx.appRoot}.`);
}

/** `localboard service install|uninstall|restart|status` (macOS launchd). */
export function serviceCommand(ctx: ManageContext, action: string | undefined): void {
  if (!serviceSupported()) throw new Error("`localboard service` supports macOS only for now.");
  const controller = serviceController(ctx);
  const label = serviceLabel(ctx.explicitHome);
  if (action === "install") {
    const { layout } = installedRuntime(ctx);
    controller.install(definitionFor(ctx, layout, ctx.executable), { start: true });
    ctx.log(`Installed and started the background service ${label} (v${ctx.currentVersion}).`);
    return;
  }
  if (action === "uninstall") {
    controller.uninstall(label);
    ctx.log(`Removed the background service ${label}. Your profiles and settings stay.`);
    return;
  }
  if (action === "restart") {
    if (!controller.status(label).installed) throw new Error("The background service is not installed. Run `localboard service install`.");
    controller.restart(label);
    ctx.log(`Restarted the background service ${label}.`);
    return;
  }
  if (action === "status" || action === undefined) {
    const status = controller.status(label);
    ctx.log(`Service:  ${label}`);
    ctx.log(`State:    ${!status.installed ? "not installed" : status.running ? `running (pid ${status.pid})` : "stopped"}`);
    if (status.program ?? status.plistProgram) ctx.log(`Program:  ${status.program ?? status.plistProgram}`);
    if (status.running && status.plistProgram && status.program && status.plistProgram !== status.program) {
      ctx.log("Restart pending: run `localboard service restart` to switch to the installed version.");
    }
    return;
  }
  throw new Error(`Unknown service action "${action}". Use install, uninstall, restart or status.`);
}
