import { pollWriteReceipt, fetchWriteEndpoint } from "@localboard/shared/write-transport";
import { apiURL, fetchApi } from "../lib/profile";
import { prepareOps, uploadingIn } from "./jira-media";
import { createOutbox, type OutboxEvents } from "./outbox";
import type { Op } from "@localboard/shared/jira-ops";
import { get, set } from "./store";
import { forgetWriteReceipt, rememberWriteReceipt, writeReceiptIds, writeStatusURL } from "./write-receipts";

const tabId = crypto.randomUUID();
type IssueWriteEffects = Pick<OutboxEvents, "uploadsOnly" | "answered" | "moved">;
let issueEffects: IssueWriteEffects & { beforeRecovered: (answer: import("./outbox").Answer) => Promise<void> };
const recovering = new Map<string, string>();

const UNREACHABLE = "Can't reach the LocalBoard server. Your edits are kept locally — retrying…";
const writes = createOutbox(
  {
    post: (key, body, accepted, progress) => {
      const id = "requestId" in body && typeof body.requestId === "string" ? body.requestId : undefined;
      if (id) rememberWriteReceipt(id);
      if (id && "accepted" in body && body.accepted === true) {
        accepted?.();
        return pollWriteReceipt(writeStatusURL(id), fetch, progress);
      }
      return fetchWriteEndpoint(apiURL(`/api/issues/${encodeURIComponent(key)}/ops`), {
        method: "POST", headers: { "Content-Type": "application/json", ...(id ? { "X-Localboard-Write-Id": id } : {}) },
        body: JSON.stringify(body),
      }, fetch, accepted, progress);
    },
    prepare: (key, ops) => prepareOps(key, ops),
    uploading: (ops) => uploadingIn(ops),
    clock: {
      now: () => Date.now(),
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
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
    answered: async (answer) => {
      if (answer.requestId && recovering.delete(answer.requestId) &&
        ![...recovering.values()].some(key => writes.currentKey(key) === writes.currentKey(answer.key)))
        await issueEffects.beforeRecovered(answer);
      issueEffects.answered(answer);
    },
    moved: (from, to) => issueEffects.moved(from, to),
  },
);

// A queued write waiting on an unreachable server goes as soon as the browser is back online, not at its next 5 s try (R3-chrome-D2).
if (typeof addEventListener === "function") addEventListener("online", () => {
  writes.retryNow();
});

export function connectBrowserOutbox(effects: typeof issueEffects) {
  issueEffects = effects;
  return {
    writes,
    async recoverWrites() {
      const keys = new Set<string>();
      // Receipts contain no operations. Reopen the server's immutable request even when its response was lost on reload.
      for (const id of writeReceiptIds()) {
        const response = await fetchApi(`/api/writes/${encodeURIComponent(id)}/request`);
        if (response.status === 404) { forgetWriteReceipt(id); continue; }
        if (!response.ok) throw new Error("Could not recover saved Jira writes.");
        const input: { kind: string; key: string; ops?: Op[]; board?: number } = await response.json();
        if (input.kind === "ops" && input.ops) {
          keys.add(input.key); recovering.set(id, input.key);
          writes.restore(id, input.key, input.ops, input.board);
        }
      }
      return keys;
    },

  };
}

export const {
  currentKey,
  firstKey,
  has: hasPendingWrite,
  holdsDelete: holdsCommentDelete,
  holdsDeletes: holdsCommentDeletes,
  creating: creatingIssue,
  retryNow: retryWritesNow,
} = writes;

export const draftEditorId = () => tabId;
