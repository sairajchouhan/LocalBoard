import { fetchWriteEndpoint } from "@/shared/write-transport";
import { prepareOps, uploadingIn } from "./jira-media";
import { claimChanges, flushLocalChanges, queueSave, storedChanges } from "./local-database";
import { createOutbox, type OutboxEvents } from "./outbox";
import { get, set } from "./store";

const tabId = crypto.randomUUID(),
  TAB_LOCK = "better-jira-tab:";
/** Held while this tab is open, so other tabs know its saved changes are still being sent. */
let tabLock: Promise<void> | undefined;
/** Claims the saved changes of closed tabs and sends them (set once loaded, on a writable site with Web Locks). */
let takeOverClosed: (() => Promise<void>) | undefined;
// A closing tab says goodbye, so an open tab sends what it left unsent (a create still on its way) at once, not at its
// next load. Its lock goes with the tab: waiting for it means the claim sees the tab closed (BJ-19).
const tabChannel =
  typeof window !== "undefined" && typeof BroadcastChannel === "function"
    ? new BroadcastChannel("better-jira-tabs")
    : undefined;
tabChannel?.addEventListener("message", ({ data }) => {
  if (typeof data?.discarded === "string") writes.discardCreate(data.discarded);
  const takeOver = takeOverClosed;
  if (typeof data?.closed === "string" && takeOver)
    void navigator.locks.request(TAB_LOCK + data.closed, () => {}).then(takeOver);
});
if (tabChannel)
  window.addEventListener("pagehide", (event) => {
    if (!event.persisted) tabChannel.postMessage({ closed: tabId });
  });
const holdTabLock = () =>
  (tabLock ??= new Promise((resolve) =>
    navigator.locks.request(TAB_LOCK + tabId, () => (resolve(), new Promise(() => {}))),
  ));
type IssueWriteEffects = Pick<OutboxEvents, "uploadsOnly" | "answered" | "moved" | "discarded" | "takeOver">;
let issueEffects: IssueWriteEffects;

const UNREACHABLE = "Can't reach the better-jira server. Retrying…";
const writes = createOutbox(
  {
    post: (key, body) =>
      fetchWriteEndpoint(`/api/issues/${encodeURIComponent(key)}/ops`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    prepare: (key, ops) => prepareOps(key, ops),
    uploading: (ops) => uploadingIn(ops),
    clock: {
      now: () => Date.now(),
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
    },
    tabs: {
      id: tabId,
      stored: () => storedChanges(),
      save: () => (queueSave(), flushLocalChanges()),
      ...(typeof navigator !== "undefined" && navigator.locks
        ? {
            exclusive: (fn: (live: Set<string>) => Promise<void>) =>
              navigator.locks.request("better-jira-outbox", async () => {
                const held = (await navigator.locks.query()).held ?? [];
                await fn(
                  new Set(
                    held.flatMap((l) =>
                      l.name?.startsWith(TAB_LOCK) ? [l.name.slice(TAB_LOCK.length)] : [],
                    ),
                  ),
                );
              }),
            closed: (tab: string) => navigator.locks.request(TAB_LOCK + tab, () => {}),
          }
        : {}),
      claim: (live, only) => claimChanges(tabId, live, only),
    },
  },
  {
    pending: (count) => set({ pendingWrites: count }),
    status: (perf) => set({ perf }),
    // The save status carries it in the error colour while the write retries, and drops it once the server answers (R3-chrome-D1).
    unreachable: (key) => {
      if (key) set({ writeError: { key, text: UNREACHABLE, retrying: true } });
      else if (get().writeError?.text === UNREACHABLE) set({ writeError: null });
    },
    retrying: (key, text, shown) =>
      set({
        perf: text,
        ...(shown ? { writeError: { key, text, retrying: true } } : {}),
      }),
    uploadsOnly: (key) => issueEffects.uploadsOnly(key),
    answered: (answer) => issueEffects.answered(answer),
    moved: (from, to) => issueEffects.moved(from, to),
    discarded: (key, edited) => issueEffects.discarded(key, edited),
    takeOver: (change) => issueEffects.takeOver(change),
  },
);

// A queued write waiting on an unreachable server goes as soon as the browser is back online, not at its next 5 s try (R3-chrome-D2).
if (typeof addEventListener === "function") addEventListener("online", () => writes.retryNow());

/** Issue writes and tab takeover are composed by the sync coordinator. */
export function connectBrowserOutbox(effects: IssueWriteEffects) {
  issueEffects = effects;
  return {
    writes,
    holdTabLock,
    setTabTakeover(takeOver: (() => Promise<void>) | undefined) {
      takeOverClosed = takeOver;
    },
    broadcastDiscardedCreate: (key: string) => tabChannel?.postMessage({ discarded: key }),
  };
}

// Shared queue queries and tab ownership use the same instance that sends the writes.
export const {
  currentKey,
  firstKey,
  has: hasPendingWrite,
  holdsDelete: holdsCommentDelete,
  holdsDeletes: holdsCommentDeletes,
  creating: creatingIssue,
  tab: writeTab,
  touch,
  retryNow: retryWritesNow,
} = writes;
