export const BOARD_BACKOFF_MS = [5_000, 10_000, 20_000, 45_000, 60_000] as const;
export const BOARD_IDLE_MS = 120_000;
export const OPEN_ISSUE_BACKOFF_MS = [5_000, 10_000, 20_000, 45_000] as const;
export const REMOTE_LINK_CADENCE_MS = 60_000;

export type JiraCallKind = "board" | "openIssue" | "remoteLink" | "probe" | "prProbe" | "inbox";

/** Adaptive backoff timer: fast right after writes, focus, or remote changes; steps up when nothing moves. */
export function createBackoff(steps: readonly number[], idleMs: number) {
  let index = 0;
  return {
    heat() {
      index = 0;
    },
    onResult(changed: boolean) {
      index = changed ? 0 : Math.min(index + 1, steps.length - 1);
    },
    delay(active: boolean) {
      return active ? (steps[index] ?? steps[steps.length - 1] ?? idleMs) : idleMs;
    },
    step() {
      return index;
    },
  };
}

type OpenIssueEntry = {
  step: number;
  nextCheckAt: number;
  nextRemoteLinksAt: number;
};

/** Per-issue adaptive schedule for open detail panels: backs off when `updated` is quiet and throttles `/remotelink` reads. */
export function createOpenIssueSchedule(
  now: () => number = () => Date.now(),
  steps: readonly number[] = OPEN_ISSUE_BACKOFF_MS,
  remoteLinkCadenceMs = REMOTE_LINK_CADENCE_MS,
) {
  const entries = new Map<string, OpenIssueEntry>();

  function syncOpen(openKeys: ReadonlySet<string>) {
    const t = now();
    for (const key of entries.keys()) {
      if (!openKeys.has(key)) entries.delete(key);
    }
    for (const key of openKeys) {
      if (!entries.has(key)) {
        // Opening an issue already reads details + remote links via `details.read`, so remote links wait a full cadence.
        entries.set(key, {
          step: 0,
          nextCheckAt: t + (steps[0] ?? 5_000),
          nextRemoteLinksAt: t + remoteLinkCadenceMs,
        });
      }
    }
  }

  return {
    syncOpen,
    due(openKeys: ReadonlySet<string>) {
      syncOpen(openKeys);
      const t = now();
      const ready: { key: string; checkRemoteLinks: boolean }[] = [];
      for (const [key, entry] of entries) {
        if (entry.nextCheckAt <= t) {
          ready.push({ key, checkRemoteLinks: entry.nextRemoteLinksAt <= t });
        }
      }
      return ready;
    },
    record(key: string, changed: boolean, checkedRemoteLinks: boolean) {
      const entry = entries.get(key);
      if (!entry) return;
      const t = now();
      entry.step = changed ? 0 : Math.min(entry.step + 1, steps.length - 1);
      entry.nextCheckAt = t + (steps[entry.step] ?? steps[steps.length - 1] ?? 45_000);
      if (checkedRemoteLinks) entry.nextRemoteLinksAt = t + remoteLinkCadenceMs;
    },
    heat(key?: string, immediate = false) {
      const t = now();
      const at = immediate ? t : t + (steps[0] ?? 5_000);
      if (key !== undefined) {
        const entry = entries.get(key);
        if (!entry) return;
        entry.step = 0;
        entry.nextCheckAt = at;
        return;
      }
      for (const entry of entries.values()) {
        entry.step = 0;
        entry.nextCheckAt = at;
      }
    },
    msUntilNext(openKeys: ReadonlySet<string>, maxWaitMs = 60_000) {
      syncOpen(openKeys);
      if (!entries.size) return maxWaitMs;
      const t = now();
      let earliest = Infinity;
      for (const entry of entries.values()) {
        if (entry.nextCheckAt < earliest) earliest = entry.nextCheckAt;
      }
      return Math.max(250, Math.min(maxWaitMs, earliest - t));
    },
  };
}

/** Lightweight rolling telemetry for measuring Jira pull rates and SSE push efficiency. */
export function createSyncTelemetry(now: () => number = () => Date.now()) {
  const startedAt = now();
  const jiraTotal: Record<JiraCallKind, number> = {
    board: 0,
    openIssue: 0,
    remoteLink: 0,
    probe: 0,
    prProbe: 0,
    inbox: 0,
  };
  const recent: { at: number; kind: JiraCallKind }[] = [];
  let sseDeltaPushes = 0;
  let sseFallbackPings = 0;
  let httpPropertyPolls = 0;
  let bootCacheHits = 0;
  let bootCacheMisses = 0;

  function prune(t: number) {
    const cutoff = t - 60_000;
    while (recent.length && recent[0]!.at < cutoff) recent.shift();
  }

  return {
    recordJira(kind: JiraCallKind) {
      const t = now();
      jiraTotal[kind]++;
      recent.push({ at: t, kind });
      prune(t);
    },
    recordSseDelta() {
      sseDeltaPushes++;
    },
    recordSseFallback() {
      sseFallbackPings++;
    },
    recordHttpPoll() {
      httpPropertyPolls++;
    },
    recordBootCache(hit: boolean) {
      if (hit) bootCacheHits++;
      else bootCacheMisses++;
    },
    snapshot(extra: { boardDelayMs: number; activeClients: number; openIssues: number }) {
      const t = now();
      prune(t);
      const lastMinuteByKind: Record<JiraCallKind, number> = {
        board: 0,
        openIssue: 0,
        remoteLink: 0,
        probe: 0,
        prProbe: 0,
        inbox: 0,
      };
      for (const item of recent) lastMinuteByKind[item.kind]++;
      return {
        uptimeSeconds: Math.round((t - startedAt) / 1000),
        jiraRequestsLastMinute: recent.length,
        jiraRequestsLastMinuteByKind: lastMinuteByKind,
        jiraRequestsTotal: { ...jiraTotal },
        hop1: {
          sseDeltaPushes,
          sseFallbackPings,
          httpPropertyPolls,
          bootCacheHits,
          bootCacheMisses,
        },
        scheduler: extra,
      };
    },
  };
}
