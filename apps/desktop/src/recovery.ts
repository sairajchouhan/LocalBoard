// Adapted from pingdotgg/t3code@2306a1f2 apps/desktop/src/window/DesktopWindow.ts and backend/DesktopBackendManager.ts
export const RENDERER_RELOAD_DELAY_MS = 500;
export const RENDERER_MAX_RELOADS = 3;
export const RENDERER_RELOAD_WINDOW_MS = 60_000;
export const BACKEND_RESTART_INITIAL_MS = 500;
export const BACKEND_RESTART_MAX_MS = 10_000;

export const RECOVERABLE_RENDER_EXITS = new Set(["crashed", "oom", "killed", "abnormal-exit"]);

/**
 * When to reload a crashed renderer, given the reloads already scheduled. Past three reloads in 60 s it waits for the
 * oldest to leave the window instead of giving up, so a crash loop backs off but never leaves the window blank (T3).
 */
export function rendererReload(history: readonly number[], now: number): { delay: number; history: number[] } {
  const recent = history.filter((at) => now - at < RENDERER_RELOAD_WINDOW_MS);
  const oldest = recent.length >= RENDERER_MAX_RELOADS ? recent[recent.length - RENDERER_MAX_RELOADS] : undefined;
  const delay = oldest === undefined
    ? RENDERER_RELOAD_DELAY_MS
    : Math.max(RENDERER_RELOAD_DELAY_MS, oldest + RENDERER_RELOAD_WINDOW_MS - now);
  return { delay, history: [...recent, now + delay] };
}

/** 500 ms, doubling per consecutive failure, capped at 10 s. */
export const backendRestartDelay = (attempt: number) =>
  Math.min(BACKEND_RESTART_INITIAL_MS * 2 ** Math.max(0, attempt), BACKEND_RESTART_MAX_MS);

/** One retry at a time. A successful navigation, manual reload or closed window supersedes it. */
export function windowRecovery(reload: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  let crashes: number[] = [];
  const cancel = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  const retry = () => {
    if (timer === undefined) return;
    cancel();
    reload();
  };
  return {
    cancel,
    retry,
    loaded() {
      cancel();
      failures = 0;
    },
    failed() {
      timer ??= setTimeout(retry, backendRestartDelay(failures++));
    },
    crashed() {
      cancel();
      const plan = rendererReload(crashes, Date.now());
      crashes = plan.history;
      timer = setTimeout(retry, plan.delay);
      return plan.delay;
    },
  };
}
