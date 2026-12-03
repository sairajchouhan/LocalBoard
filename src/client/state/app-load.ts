import { chunkReload, retryImport } from "@/client/lib/chunk-reload";
import { type User, type Full, type Board, type JiraOptions } from "@/shared/issue-model";
import { assertNever, sendWriteRequest } from "@/shared/write-transport";
/**
 * Loading the app: the account, boards, issues and saved views from the server, this account's saved local data over
 * them, then the poll, Jira sync and the window listeners. The app machine runs a load and keeps its error on
 * `loadError`; `load` starts one and resolves when it has settled.
 */
import {
  keyMoves,
  learnKeys,
  restartSync,
  resumeSync,
  unsentWrites,
} from "./jira-sync";
import { issuesDeletedInJira } from "./deleted-issues";
import { fetchIssueList, fetchJson, loadFull, onServerEvent, preloadFound, preloadFull, startPoll } from "./server-data";
import { queryClient } from "./query-client";
import {
  flushLocalChanges,
  localDataBlocked,
  openLocalData,
  queueSave,
  storage,
  unsavedLocalChanges,
} from "./local-database";
import { loadHistory, savedHistory } from "./undo-history";
import { localDataName } from "./local-data";
import { resetLocalEdits, savedChanges } from "./local-edits";
import { navigate, startNavigation, ui } from "@/client/features/navigation/app-navigation";
import { liveFavorites } from "@/client/features/navigation/favorites";
import { savedViewData, viewError } from "@/client/features/views/saved-view-data";
import { refreshSavedViews } from "@/client/features/views/saved-views";
import { defaultPreferences, parsePreferences } from "@/shared/view-model";
import { createActor, fromPromise, waitFor } from "xstate";
import { appMachine, inspector, StillSyncing } from "./machines";
import { syncProgress } from "./sync-problem";
import type { SyncHealth } from "@/shared/property-poll";
import {
  savedBoard,
  savedDefaults,
  savedHomeView,
  savedLastVisited,
  savedOpenIn,
  savedViewPreferences,
  savedPageFilters,
  scopePreferences,
} from "./browser-preferences";
import { resolveHomePlace } from "@/shared/home-view";
import { commit, get, set, ME } from "./store";
import { reopenComposer, restoreSelection } from "@/client/features/issue/refused-create";
import { pruneSubIssueDrafts } from "@/client/features/issue/sub-issue-draft";
import { scheduleSearchText } from "./search-text";

const app = createActor(appMachine.provide({ actors: { load: fromPromise(loadApplication) } }), {
  inspect: inspector("app"),
}).start();
app.subscribe(({ context }) => {
  if (context.error !== get().loadError || context.waiting !== get().loadWaiting)
    commit({ loadError: context.error, loadWaiting: context.waiting });
});
if (typeof window !== "undefined")
  Object.assign(window, { machines: { ui, app, storage }, queryClient, loadFull });

const settled = (s: ReturnType<typeof app.getSnapshot>) =>
  s.matches("ready") || s.matches("failed");
export async function load() {
  app.send({ type: "load" });
  await waitFor(app, settled);
}
/** Exits setup mode after the server hot-reloads into the full Jira mirror and starts loading boards immediately. */
export async function reloadAfterSetup() {
  commit({ needsSetup: null, loadError: "", loadWaiting: true });
  app.send({ type: "reload" });
  await waitFor(app, settled);
}
/** The issue an issue page's address names (`/issue/KEY/…`), as Linear's `preloadTargetForPath` reads it. Jira keys
 *  need no decoding. */
const issueOfPath = (path: string) => path.match(/^\/issue\/([^/]+)/)?.[1];
/** Window listeners are added by the first load only; a storage retry loads again. */
let listening = false;
async function loadApplication() {
  const opened = issueOfPath(location.pathname);
  if (opened) preloadFull(opened);
  const client = await fetchJson<{
    needsSetup?: boolean;
    site: string;
    email?: string;
    hasToken?: boolean;
    boards?: number[];
    writes?: boolean;
    tokenPage?: string;
    user?: User;
    writable?: boolean;
  }>("/api/client");
  if (client.needsSetup) {
    commit({
      needsSetup: {
        site: client.site ?? "",
        email: client.email ?? "",
        hasToken: Boolean(client.hasToken),
        boards: Array.isArray(client.boards) ? client.boards : [],
        writes: client.writes !== false,
        tokenPage: client.tokenPage ?? "https://id.atlassian.com/manage-profile/security/api-tokens",
      },
      loadError: "",
      loadWaiting: false,
    });
    return;
  }
  if (get().needsSetup) commit({ needsSetup: null });
  if (!client.site || !client.user?.id || !client.user.name)
    throw new Error("Jira account setup is incomplete");
  Object.assign(ME, client.user);
  const namespace = `${client.site}/${client.user.id}`;
  scopePreferences(namespace);
  // Views load with the issues, so a view route paints as the view, never the plain board first.
  const [boards, listed, savedViews] = await Promise.all([
    fetchJson<Board[]>("/api/boards"),
    fetchIssueList(),
    savedViewData.load(true),
  ]);
  // The address names an issue no board holds: its preloaded read had the mirror keep it, so it is in the list read after.
  const { issues: remote, revision } =
    opened && !listed.issues.some((i) => i.key === opened) && (await preloadFound(opened))
      ? await fetchIssueList()
      : listed;
  // A board shows once its first sync has read its first page (BJ-338); until then say how far it has got, or why it can't.
  if (!boards.length) {
    const health = await fetchJson<SyncHealth>("/api/sync");
    if (health.errors.length) throw new Error(health.errors.join(" "));
    throw new StillSyncing(syncProgress(health));
  }
  const { local, start: startSaving } = await openLocalData(localDataName(namespace, client.writable === true), {
    snapshot: () => ({ changes: savedChanges(), ...savedHistory(), keys: keyMoves() }),
    moved: learnKeys,
  });
  const defaults = savedDefaults();
  const preferences = savedViewPreferences(),
    pageFilters = savedPageFilters();
  for (const b of boards)
    if (!preferences[b.id]) {
      const display = parsePreferences({ display: defaults[b.id] }).display;
      if (!defaults[b.id]) display.openIn = savedOpenIn();
      preferences[b.id] = { ...defaultPreferences(), display };
    }
  const last = savedBoard();
  const lastVisited = savedLastVisited();
  const fallbackBoard = boards.some((b) => b.id === last) ? last : boards[0]!.id;
  const home = resolveHomePlace(savedHomeView(), {
    lastBoard: fallbackBoard,
    scope: (id) => (preferences[id] ?? defaultPreferences()).scope,
    hasBoard: (id) => boards.some((b) => b.id === id),
    hasView: (id) => savedViews.some((v) => v.id === id),
    lastVisited,
  });
  const board = home.to === "board" && boards.some((b) => b.id === home.board) ? home.board : fallbackBoard;
  const issues = new Map(remote.map((i) => [i.key, i])),
    full = new Map<string, Full>();
  resetLocalEdits();
  restartSync(local, remote, issues, full, client.writable === true, {
    restoreSelection,
    reopenComposer,
    issuesDeleted: issuesDeletedInJira,
  });
  // Undo covers this tab's own edits only, as Linear's per-client history does; a reload keeps them (R2-inbox-D3).
  const history = loadHistory(local);
  scheduleSearchText();
  set({
    boards,
    site: client.site,
    namespace,
    writable: client.writable === true,
    issues,
    mirrorRevision: revision,
    full,
    defaults,
    preferences,
    pageFilters,
    savedViews,
    favorites: liveFavorites(savedViews),
    ...history,
  });
  navigate({ board, view: preferences[board]?.display.openIn ?? "side" });
  startSaving();
  if (client.writable === true) pruneSubIssueDrafts(namespace, issues);
  resumeSync(local.changes);
  if (!listening) {
    listening = true;
    const reloadViews = () => void refreshSavedViews().catch(viewError);
    window.addEventListener("focus", reloadViews);
    // Another tab saved, renamed or deleted a view: re-read them now, not on the next focus (R3-views-filters-D-5).
    onServerEvent("views", reloadViews);
    startNavigation();
    window.addEventListener("beforeunload", (event) => {
      // Jobs waiting on another tab's create are saved, and replayed by whichever tab sends that create.
      if (!writesSettled()) {
        event.preventDefault();
        event.returnValue = "";
      }
    });
    // A chunk gone after a rebuild reloads only once leaving would lose nothing (Linear's `reloadAfterPendingWrites`).
    chunkReload.whenSettled(writesSettled);
  }
  startPoll({
    issuesDeleted: issuesDeletedInJira,
    selectFallbackBoard: (board) => navigate({ board, selected: null, panel: false }),
  });
  if (get().writable)
    void retryImport(() => import("@/client/features/issue/draft-uploads")).then(({ keepDraftUploadsClean }) =>
      keepDraftUploadsClean(namespace, () => JSON.stringify(savedChanges()), {
        full: async (key) => {
          const response = await fetch(`/api/issues/${encodeURIComponent(key)}`);
          if (response.status === 404) return null;
          if (!response.ok) throw new Error("Could not read the issue");
          return response.json();
        },
        uploaded: async (client) => {
          const response = await fetch(`/api/uploads/${encodeURIComponent(client)}`);
          if (response.status === 404) return undefined;
          if (!response.ok) throw new Error("Could not read the upload");
          return response.json();
        },
        remove: async (key, id) => {
          const outcome = await sendWriteRequest<{ error?: string }>(
            `/api/issues/${encodeURIComponent(key)}/ops`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                ops: [{ op: "attachment.delete", id }],
                // Only places an issue no board holds yet (issue-store.ts `claim`).
                board: get().issues.get(key)?.boards[0],
              }),
            },
            { fallbackError: "No answer" },
          );
          switch (outcome.kind) {
            case "ok":
              if (outcome.data?.error) throw new Error(outcome.data.error);
              return;
            case "unreachable":
            case "no_answer":
            case "refused":
              throw new Error(outcome.error);
            default:
              return assertNever(outcome);
          }
        },
      }),
    );
  if (get().writable)
    fetchJson<JiraOptions>("/api/options", 5 * 60_000).then(
      (options) => set({ options }),
      () => {},
    );
  clockTimer ??= setInterval(() => set({ clock: Date.now() }), 60000);
}

/** Leaving now would lose nothing: no local save running or failed, no Jira write this tab must still send. */
const writesSettled = () => !unsavedLocalChanges() && !unsentWrites();
let clockTimer: ReturnType<typeof setInterval> | undefined;
export async function retryLocalStorage() {
  if (localDataBlocked()) {
    app.send({ type: "reload" });
    await waitFor(app, settled);
  } else {
    queueSave();
    await flushLocalChanges();
  }
}
