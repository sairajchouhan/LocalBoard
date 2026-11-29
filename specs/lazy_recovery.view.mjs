export const title = "better-jira lazy chunk recovery (React 19 Suspense, ErrorBoundary, MediaView)";

export const state = (v) => ({
  Lazy:
    v.reactPhase === "unmounted"
      ? "Not mounted"
      : v.reactPhase === "suspending"
        ? `Loading (${v.net}, offline tries ${v.attempts})`
        : v.reactPhase === "retry_render"
          ? v.wrapper === "fresh"
            ? "React retry sees reset wrapper"
            : "React retry sees rejected wrapper"
          : v.reactPhase === "fallback"
            ? v.poisoned
              ? "Poisoned error fallback"
              : "Error fallback (ready to retry)"
            : "Rendered",
  Media:
    v.mediaState === "unmounted"
      ? "Not mounted"
      : v.mediaState === "fetching"
        ? `Loading (${v.net})`
        : v.mediaState === "loading_offline"
          ? "Offline placeholder"
          : v.mediaState === "stuck_loading"
            ? "Stuck on loading placeholder"
            : "Rendered",
});

export const step = (action) => {
  const labels = {
    MountLazy: "open lazy UI",
    FetchRejectsOffline: "chunk fetch fails offline",
    FetchResolvesOnline: "chunk fetch succeeds online",
    TimerResetsBeforeRetry: "timer resets wrapper before retry render",
    ReactRetryRender: "React runs client retry render",
    GoOnline: "browser reconnects",
    RetryFromFallback: "user retries after reconnect",
    MountMedia: "open media attachment",
    MediaFetchFailsOffline: "media chunk fails offline",
    MediaFetchResolvesOnline: "media chunk loads online",
    Done: "settled",
  };
  return labels[action] ?? action;
};

export const group = (v) =>
  v.poisoned || v.mediaState === "stuck_loading" || (v.net === "offline" && v.attempts > 1)
    ? "error"
    : v.reactPhase === "rendered" && v.mediaState === "rendered"
      ? "done"
      : "active";

export const colors = { active: "blue", done: "teal", error: "pink" };
