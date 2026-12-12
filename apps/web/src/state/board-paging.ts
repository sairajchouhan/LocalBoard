import type { Board, Issue } from "@localboard/shared/issue-model";
import type { Preferences } from "@localboard/shared/view-model";
import { fetchApi } from "../lib/profile";
import { get, set, subscribe, type State } from "./store";
import { hasWorkspaceSearchEdits, mergeBootRemainder } from "./local-edits";

export const BOARD_PAGE_SIZE = 128;
export type BoardPage = { revision: number; total: number; issues: Issue[] };
export type PagedColumn = { statuses: string[]; total: number; keys: string[] };
export type BoardPaging = {
  board: number;
  revision: number;
  descending: boolean;
  columns: Record<string, PagedColumn>;
  recovering?: boolean;
  error?: string;
};

export function supportsBoardPaging(board: Board, prefs: Preferences): boolean {
  const d = prefs.display;
  const statuses = board.columns.flatMap((column) => column.statuses.map((status) => status.id));
  return !board.sprints && prefs.scope === "all" && prefs.filters.children.length === 0 &&
    d.layout === "board" && d.columns === "status" && d.rows === "none" && d.ordering === "manual" &&
    !d.completedRecency && d.completedIssues === "all" && d.subIssues &&
    statuses.length > 0 && new Set(statuses).size === statuses.length &&
    new Set(board.columns.map((column) => column.name)).size === board.columns.length;
}

export async function fetchBoardPage(
  board: number, statuses: string[], offset: number, descending: boolean, revision?: number,
  signal: AbortSignal = AbortSignal.timeout(15_000), limit = BOARD_PAGE_SIZE,
): Promise<BoardPage | null> {
  const response = await fetchApi("/api/board-page", {
    method: "POST", headers: { "Content-Type": "application/json" }, signal,
    body: JSON.stringify({ board, statuses, offset, limit, descending, ...(revision === undefined ? {} : { revision }) }),
  });
  if (!response.ok) return null;
  const page = await response.json() as BoardPage | null;
  if (!page) return null;
  if (!Number.isSafeInteger(page.revision) || page.revision <= 0 ||
      !Number.isSafeInteger(page.total) || page.total < 0 || !Array.isArray(page.issues) ||
      page.issues.length !== Math.min(limit, Math.max(0, page.total - offset)) ||
      revision !== undefined && page.revision !== revision ||
      page.issues.some((issue) => !issue || typeof issue.key !== "string" || typeof issue.summary !== "string" ||
        !Array.isArray(issue.boards) || !issue.boards.includes(board) || statuses.length > 0 && !statuses.includes(issue.status)) ||
      new Set(page.issues.map((issue) => issue.key)).size !== page.issues.length) return null;
  return page;
}

export async function readPagedBoard(board: Board, prefs: Preferences, signal?: AbortSignal) {
  if (!supportsBoardPaging(board, prefs)) return null;
  const first = await fetchBoardPage(board.id, [], 0, prefs.display.descending, undefined, signal, 1);
  if (!first || first.total < 5000) return null;
  const columns: Record<string, PagedColumn> = Object.create(null);
  const issues: Issue[] = [];
  for (const column of board.columns) {
    const statuses = column.statuses.map((status) => status.id);
    if (!statuses.length) { columns[column.name] = { statuses, total: 0, keys: [] }; continue; }
    const page = await fetchBoardPage(board.id, statuses, 0, prefs.display.descending, first.revision, signal);
    if (!page) return null;
    columns[column.name] = { statuses, total: page.total, keys: page.issues.map((issue) => issue.key) };
    issues.push(...page.issues);
  }
  if (Object.values(columns).reduce((total, column) => total + column.total, 0) !== first.total) return null;
  return { kind: "paged" as const, issues, revision: first.revision,
    paging: { board: board.id, revision: first.revision, descending: prefs.display.descending, columns } satisfies BoardPaging };
}

export function pagingTarget(state: State): Board | undefined {
  const board = state.boards.find((candidate) => candidate.id === state.board);
  const prefs = state.effectiveViewPreferences ?? state.preferences[state.board];
  if (!board || !prefs || state.mine || state.person || state.inbox || state.epics || state.document ||
      state.activeViewId || state.editorDraft || state.query || state.findInView || state.details ||
      state.overlay || state.toolbar || state.pendingWrites ||
      state.panel && (!state.selected || !state.issues.has(state.selected)) ||
      !supportsBoardPaging(board, prefs)) return;
  return board;
}

export function pagedCorpusReady(state: State): boolean {
  return !state.boardPaging || !state.boardPaging.recovering && pagingTarget(state)?.id === state.boardPaging.board &&
    state.preferences[state.board]?.display.descending === state.boardPaging.descending;
}

let completing: Promise<void> | undefined;
export function ensureCompleteIssues(): Promise<void> {
  if (completing) return completing;
  if (!get().boardPaging) return Promise.resolve();
  set({ boardPaging: { ...get().boardPaging!, recovering: true, error: undefined } });
  const request = (async () => {
    const { fetchIssueList, refetchProperties } = await import("./server-data");
    const remote = await fetchIssueList(AbortSignal.timeout(15_000));
    // Keep this tab's edits and fetched details. The following authoritative poll reconciles remote changes and deletions.
    if (!get().boardPaging?.recovering) return;
    set({ issues: mergeBootRemainder(remote.issues), boardPaging: null, mirrorRevision: 0 });
    await refetchProperties();
  })().catch((error: unknown) => {
    if (get().boardPaging) set({ boardPaging: { ...get().boardPaging!, recovering: true,
      error: error instanceof Error ? error.message : "Could not load all issues" } });
    throw error;
  }).finally(() => { if (completing === request) completing = undefined; });
  completing = request;
  return request;
}

const reading = new Map<PagedColumn, Promise<void>>();
export function loadNextBoardPage(columnId: string): Promise<void> {
  const paging = get().boardPaging, column = paging?.columns[columnId];
  if (!paging || paging.recovering || !column || column.keys.length >= column.total) return Promise.resolve();
  const pending = reading.get(column);
  if (pending) return pending;
  const request = (async () => {
    const page = await fetchBoardPage(paging.board, column.statuses, column.keys.length, paging.descending, paging.revision);
    const active = get().boardPaging;
    if (!active || active.recovering || active.columns[columnId] !== column) return;
    if (!page || page.total !== column.total || page.issues.some((issue) => column.keys.includes(issue.key))) {
      await ensureCompleteIssues();
      return;
    }
    set({ issues: mergeBootRemainder(page.issues), boardPaging: { ...active,
      columns: { ...active.columns, [columnId]: { ...column, keys: [...column.keys, ...page.issues.map((issue) => issue.key)] } } } });
  })().catch(() => ensureCompleteIssues()).finally(() => { reading.delete(column); });
  reading.set(column, request);
  return request;
}

export function pageForKey(key: string | null) {
  if (!key) return;
  const paging = get().boardPaging;
  if (!paging || paging.recovering) return;
  for (const [id, column] of Object.entries(paging.columns)) {
    const index = column.keys.indexOf(key);
    if (index >= 0) return { id, column, index };
  }
}

const recent = new Map<number, { paging: BoardPaging; issues: State["issues"] }>();
let started = false;
let switching = false;
export function startBoardPaging() {
  if (started) return;
  started = true;
  subscribe(() => {
    const state = get(), paging = state.boardPaging;
    if (!paging || paging.recovering) {
      recent.clear();
      return;
    }
    const target = pagingTarget(state);
    if (state.mirrorRevision !== paging.revision || hasWorkspaceSearchEdits() || !target || state.preferences[state.board]?.display.descending !== paging.descending) {
      void ensureCompleteIssues().catch(() => {});
      return;
    }
    if (target.id === paging.board) {
      const position = pageForKey(state.selected);
      if (position && position.index >= position.column.keys.length - 16)
        void loadNextBoardPage(position.id).catch(() => {});
      return;
    }
    if (switching) return;
    const cached = recent.get(target.id);
    recent.delete(target.id);
    recent.set(paging.board, { paging, issues: state.issues });
    if (recent.size > 2) recent.delete(recent.keys().next().value!);
    if (cached && cached.paging.revision === paging.revision && cached.paging.descending === paging.descending) {
      set({ issues: cached.issues, boardPaging: cached.paging });
      return;
    }
    switching = true;
    const prefs = state.preferences[target.id]!;
    void readPagedBoard(target, prefs).then((boot) => {
      if (get().boardPaging !== paging || hasWorkspaceSearchEdits()) return;
      if (get().board !== target.id) return;
      if (!boot || boot.revision !== paging.revision) return ensureCompleteIssues();
      set({ issues: new Map(boot.issues.map(issue => [issue.key, issue])), boardPaging: boot.paging });
    }).catch(() => ensureCompleteIssues()).catch(() => {}).finally(() => { switching = false; reconcile(); });
  });
}
function reconcile() {
  // Trigger the same subscription after a board changed again during its read.
  if (get().boardPaging && !pagedCorpusReady(get())) set({ boardPaging: { ...get().boardPaging! } });
}
