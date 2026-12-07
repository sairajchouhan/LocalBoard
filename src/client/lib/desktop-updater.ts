import { useSyncExternalStore } from "react";

export type DesktopUpdatePhase =
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "ready"
  | "up-to-date"
  | "error";

export type DesktopUpdateStatus = {
  phase: DesktopUpdatePhase;
  currentVersion: string;
  version?: string;
  progress?: number;
  error?: string;
};

type TauriInternals = { invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> };

function invokeTauri<T>(cmd: string): Promise<T> {
  const invoke = (globalThis as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__?.invoke;
  if (typeof invoke !== "function") return Promise.reject(new Error("Desktop updater unavailable"));
  return invoke(cmd) as Promise<T>;
}

export function isDesktopApp(): boolean {
  return Boolean(
    typeof window !== "undefined" &&
      (window as { __LOCALBOARD_DESKTOP__?: boolean }).__LOCALBOARD_DESKTOP__,
  );
}

let current: DesktopUpdateStatus | null = null;
let initialized = false;
const listeners = new Set<() => void>();

function emit(next: DesktopUpdateStatus) {
  current = next;
  for (const fn of listeners) fn();
}

function ensureInitialized() {
  if (initialized || !isDesktopApp()) return;
  initialized = true;
  (window as { localboardUpdateStatus?: (next: DesktopUpdateStatus) => void }).localboardUpdateStatus = emit;
  void invokeTauri<DesktopUpdateStatus>("desktop_update_status")
    .then(emit)
    .catch(() => {});
}

function subscribe(fn: () => void) {
  ensureInitialized();
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function getSnapshot(): DesktopUpdateStatus | null {
  ensureInitialized();
  return current;
}

/** Reactive Desktop update state. Always returns `null` when running in a regular browser tab. */
export function useDesktopUpdate(): DesktopUpdateStatus | null {
  return useSyncExternalStore(subscribe, getSnapshot, () => null);
}

function reportError(err: unknown) {
  const message = err instanceof Error ? err.message : typeof err === "string" ? err : "Update failed";
  emit({
    ...(current ?? { currentVersion: "" }),
    phase: "error",
    error: message,
  });
}

export function checkForDesktopUpdate() {
  if (!isDesktopApp()) return Promise.resolve();
  return invokeTauri<void>("desktop_check_update").catch(reportError);
}

export function installDesktopUpdate() {
  if (!isDesktopApp()) return Promise.resolve();
  return invokeTauri<void>("desktop_install_update").catch(reportError);
}
