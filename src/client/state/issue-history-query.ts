import { AsyncQueuer, Debouncer } from "@tanstack/pacer";
import type { Query, QueryClient } from "@tanstack/query-core";
import type { HistoryEntry } from "@/shared/jira-history";
import { isAppKey } from "@/shared/jira-ops";

export type HistoryKey = readonly ["history", string, string];
export const historyOptions = (key: string, stamp: string | undefined) => ({
  queryKey: ["history", key, stamp ?? ""] as const,
  queryFn: async (): Promise<HistoryEntry[]> => {
    const response = await fetch(`/api/issues/${encodeURIComponent(key)}/history`);
    if (!response.ok) throw new Error("Could not load the issue's Jira history");
    return response.json();
  },
  // An issue made here (PREFIX-NEWn) has no Jira changelog until Jira keys it: nothing to ask for (R3 history storm).
  enabled: !isAppKey(key),
  // A key Jira has just given can reach the mirror a moment later: ask a few more times, backing off, then stop. A failed
  // read is not asked again by the next subscriber; only a new `updated` (a new query) reads again.
  retry: 3,
  retryOnMount: false,
  // Jira's record moved (a new `updated`): read again, keeping this issue's old history on screen meanwhile; never another issue's.
  placeholderData: (previous: HistoryEntry[] | undefined, query?: Query<HistoryEntry[], Error, HistoryEntry[], HistoryKey>) =>
    query?.queryKey[1] === key ? previous : undefined,
  staleTime: Infinity,
});

/**
 * Reads an issue's Jira history before it opens, so its Activity shows at once instead of under the loading fallback
 * (activity-loading.tsx). Linear never waits here: its route loader runs on hover (`sst` → the issue route's loader with
 * `type: "hover"`, startup-root) and hydrates from data already in the client. Jira's changelog is one request per issue, so a
 * warm goes into the same Query entry the open reads (`historyOptions`), behind a small queue: at most `concurrency` reads at
 * once, newest intent first, never one already held, in flight or failed.
 */
export type HistoryWarmer = {
  /** Reads `key`'s history now (through the queue) unless it is held, reading, or failed before. */
  warm: (key: string) => Promise<void>;
  /** `warm` once the selection has rested (j/k held down never fires on every step). */
  warmSoon: (key: string) => void;
};

type Deps = {
  client: QueryClient;
  /** Loads the issue's details; the history's cache key is their Jira `updated`, as the open reads it. */
  loadDetails: (key: string) => Promise<unknown>;
  /** The details' Jira `updated`, once they are here. */
  stampOf: (key: string) => string | undefined;
  /** Reads at once. Two leave the browser's other connections to the open's own reads. */
  concurrency?: number;
  /** Intents waiting beyond this are dropped oldest first: a long sweep never queues ahead of where the pointer rests. */
  maxPending?: number;
  /** How long the selection rests before `warmSoon` reads (Linear's hover sample, `tst.interval`). */
  selectionWait?: number;
};

type Target = { key: string; stamp: string };
const id = (t: Target) => `${t.key}\n${t.stamp}`;

export function createHistoryWarmer({ client, loadDetails, stampOf, concurrency = 2, maxPending = 4, selectionWait = 100 }: Deps): HistoryWarmer {
  // A warm that failed is never tried again this session: the open does its own read, with its own retries.
  const failed = new Set<string>();
  const queryOf = (t: Target) => client.getQueryCache().find({ queryKey: historyOptions(t.key, t.stamp).queryKey, exact: true });
  /** Held, reading, or once failed: nothing to warm. An entry with an error has no data and counts as stale, so prefetching it
   *  would read it again on every hover. */
  const settled = (t: Target) => {
    if (failed.has(id(t))) return true;
    const state = queryOf(t)?.state;
    return !!state && (state.data !== undefined || state.fetchStatus !== "idle" || state.status === "error");
  };
  const queue = new AsyncQueuer<Target>(
    async (t) => {
      if (settled(t)) return;
      // The open's own options, so an open that joins this read gets the same retries and the same entry.
      await client.prefetchQuery(historyOptions(t.key, t.stamp));
      const query = queryOf(t);
      if (query?.state.status !== "error") return;
      failed.add(id(t));
      // An errored entry stays errored for the open (`retryOnMount: false`): with nobody showing it, drop it so the open reads.
      if (!query.getObserversCount()) client.removeQueries({ queryKey: query.queryKey, exact: true });
    },
    { concurrency, getItemsFrom: "back", throwOnError: false },
  );
  async function warm(key: string) {
    if (isAppKey(key)) return;
    await loadDetails(key);
    const stamp = stampOf(key);
    // No details (Jira refused them): the open shows no Activity to wait for.
    if (stamp === undefined) return;
    const target = { key, stamp };
    if (settled(target) || queue.peekAllItems().some((t) => id(t) === id(target))) return;
    while (queue.peekPendingItems().length >= maxPending) queue.getNextItem("front");
    queue.addItem(target);
    // Pacer's queue fills free slots only on its own tick, which stays pending while any read runs: without this, a second
    // warm waits for the first to finish. `stop` clears the pending tick and `start` fills the free slots now.
    if (queue.peekActiveItems().length < concurrency) {
      queue.stop();
      queue.start();
    }
  }
  const soon = new Debouncer((key: string) => void warm(key), { wait: selectionWait });
  return { warm, warmSoon: (key) => soon.maybeExecute(key) };
}
