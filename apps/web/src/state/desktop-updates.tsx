/**
 * The desktop app's update offer, drawn as Linear draws its own (startup-root `desktop-update`): one persistent toast,
 * "Update available" with a text button, "Update failed" in red when the new version did not install, closed for a version
 * until something new happens. LocalBoard keeps T3's two user steps (download, then restart), so the same toast moves
 * through Download → a progress line → Restart, each a click away. Main owns the state (apps/desktop/src/updates.ts);
 * this only shows it and forwards the clicks.
 */
import { useState, useSyncExternalStore } from "react";
import type { DesktopBridge } from "@localboard/contracts/desktop-bridge";
import type { DesktopUpdateState } from "@localboard/contracts/desktop-update";
import { Toast } from "../components/toast";
import { toasts } from "../components/toast-queue";
import { readStorage } from "../lib/browser-storage";
import { showNotification } from "./app-notifications";

export const UPDATE_TOAST_ID = "desktop-update";
const DISMISSED_KEY = "localboard.desktop-update.dismissed";

type Phase = "offer" | "downloading" | "ready" | "failed" | "not-applied";

let bridge: DesktopBridge | undefined;
let state: DesktopUpdateState | undefined;
/** The phase and version the toast shows ("offer:0.0.2"), or undefined while none is up. */
let shown: string | undefined;
let removing = false;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** The desktop updater's state as main last sent it; undefined outside the desktop app. */
export const useDesktopUpdate = () => useSyncExternalStore(subscribe, () => state);

export function updatePhase(update: DesktopUpdateState | undefined): Phase | undefined {
  if (!update?.enabled && !update?.notAppliedVersion) return undefined;
  if (update.status === "downloading") return "downloading";
  if (update.errorContext === "install" || (update.errorContext === "download" && update.message)) return "failed";
  if (update.status === "downloaded") return "ready";
  if (update.notAppliedVersion) return "not-applied";
  if (update.status === "available") return "offer";
  return undefined;
}

const versionOf = (update: DesktopUpdateState) =>
  update.notAppliedVersion ?? update.downloadedVersion ?? update.availableVersion ?? update.currentVersion;

function dismissed(key: string) {
  return readStorage(DISMISSED_KEY) === key;
}

function remove() {
  removing = true;
  toasts.dismiss(UPDATE_TOAST_ID);
  removing = false;
  shown = undefined;
}

function present(previous: DesktopUpdateState | undefined, next: DesktopUpdateState) {
  const asked = previous !== undefined && next.userCheck > previous.userCheck;
  const phase = updatePhase(next);
  if (!phase) {
    if (shown) remove();
    if (!asked) return;
    // A check the user asked for always gets an answer (Linear's menu check says so too).
    if (!next.enabled) showNotification({ text: "Updates are off", detail: next.message ?? undefined });
    else if (next.status === "error") showNotification({ text: "Couldn’t check for updates", detail: next.message ?? undefined, error: true });
    else showNotification({ text: "LocalBoard is up to date", detail: `You have the newest version, ${next.currentVersion}.` });
    return;
  }
  const key = `${phase}:${versionOf(next)}`;
  if (key === shown) return;
  // A closed offer stays closed for that version until the user checks again; a new step always shows.
  if (!asked && phase === "offer" && dismissed(key)) return;
  shown = key;
  toasts.show(<UpdateToast />, { id: UPDATE_TOAST_ID, duration: Infinity });
}

function apply(next: DesktopUpdateState) {
  const previous = state;
  state = next;
  for (const listener of listeners) listener();
  present(previous, next);
}

export function startDesktopUpdates(desktop: DesktopBridge) {
  if (bridge) return;
  bridge = desktop;
  desktop.onUpdateState(apply);
  void desktop.updateState().then((initial) => {
    if (!state) apply(initial);
  }, () => {});
  // The toast's close button: remember the version so background checks do not offer it again.
  toasts.subscribe(() => {
    if (!shown || removing || toasts.has(UPDATE_TOAST_ID)) return;
    try {
      localStorage.setItem(DISMISSED_KEY, shown);
    } catch {}
    shown = undefined;
  });
}

function UpdateToast() {
  const update = useSyncExternalStore(subscribe, () => state);
  const phase = updatePhase(update);
  if (!update || !phase || !bridge) return null;
  // Each step starts afresh (a failed restart's "Restarting…" must not stick to the next offer).
  return <UpdateStep key={`${phase}:${versionOf(update)}`} update={update} phase={phase} desktop={bridge} />;
}

function UpdateStep({ update, phase, desktop }: { update: DesktopUpdateState; phase: Phase; desktop: DesktopBridge }) {
  const [restarting, setRestarting] = useState(false);
  const version = versionOf(update);
  const act = (run: () => Promise<unknown>) => () => void run().catch(() => {});
  const retry = async () => {
    if (update.errorContext === "install") return desktop.installUpdate();
    if (update.status === "available") return desktop.downloadUpdate();
    const checked = await desktop.checkForUpdate();
    if (checked.state.status === "available") await desktop.downloadUpdate();
  };
  const failed = phase === "failed" || phase === "not-applied";
  return (
    <Toast data-toast data-update-phase={phase}>
      <Toast.Title>
        {failed && <Toast.Error />}
        {phase === "offer" && "Update available"}
        {phase === "downloading" && "Downloading update"}
        {phase === "ready" && "Update ready"}
        {failed && "Update failed"}
      </Toast.Title>
      <Toast.Description>
        {phase === "offer" && `LocalBoard ${version} is available. Download it now; the app restarts to install it.`}
        {phase === "downloading" && `LocalBoard ${version} · ${update.downloadPercent ?? 0}%`}
        {phase === "ready" && `LocalBoard ${version} is downloaded. Restart to install it.`}
        {phase === "failed" && (update.message ?? `LocalBoard ${version} could not be installed.`)}
        {phase === "not-applied" && `LocalBoard ${version} did not install; this is still ${update.currentVersion}.`}
        {phase === "downloading" && (
          <span
            className="ui-toast-progress"
            role="progressbar"
            aria-label="Download progress"
            aria-valuenow={update.downloadPercent ?? 0}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <span style={{ width: `${update.downloadPercent ?? 0}%` }} />
          </span>
        )}
      </Toast.Description>
      {phase !== "downloading" && (
        <Toast.Actions>
          {phase === "offer" && (
            <button type="button" className="ui-toast-action" onClick={act(() => desktop.downloadUpdate())}>
              Download
            </button>
          )}
          {phase === "ready" && (
            <button
              type="button"
              className="ui-toast-action"
              disabled={restarting}
              onClick={act(async () => {
                setRestarting(true);
                const result = await desktop.installUpdate();
                if (!result.accepted) setRestarting(false);
              })}
            >
              {restarting ? "Restarting…" : "Restart to update"}
            </button>
          )}
          {failed && (
            <button type="button" className="ui-toast-action" onClick={act(retry)}>
              Try again
            </button>
          )}
        </Toast.Actions>
      )}
      <Toast.Close />
    </Toast>
  );
}
