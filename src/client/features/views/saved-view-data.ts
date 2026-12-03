import { get, set } from "@/client/state/store";
import { savedViewsKey } from "@/client/state/browser-preferences";
import type { SavedView, ViewDraft } from "@/shared/saved-view-model";
import { savedViewClient } from "./saved-view-client";
import { effectiveSettings } from "./view-preferences";

export const viewError = (e: unknown) =>
  set({ perf: e instanceof Error ? e.message : "Could not save view" });
export const savedViewData = savedViewClient(
  { read: () => get().savedViews, write: (savedViews) => set({ savedViews }) },
  savedViewsKey,
  {
    getItem: (key) => localStorage.getItem(key),
    setItem: (key, value) => localStorage.setItem(key, value),
  },
  (input, init) => fetch(input, init),
);

export function createViewDraft(
  kind: SavedView["kind"] = "custom",
  board = get().board,
): ViewDraft {
  const p = effectiveSettings(board);
  return structuredClone({
    board,
    kind,
    name: "",
    description: "",
    icon: "custom-view", // Linear's new-view default (#CustomView)
    color: "gray",
    filters: p.filters,
    // Linear: a new custom view starts as a list with its details open; a tab keeps the board's layout.
    display: kind === "custom" ? { ...p.display, layout: "list" } : p.display,
    // Saved views have no Active/Backlog scope tab, so they always include all statuses (controlled via filters & Display).
    scope: "all",
    hidden: p.hidden,
    collapsed: p.collapsed,
    order: p.order,
    mine: get().mine,
  });
}
export function editViewDraft(id: string): ViewDraft {
  const v = get().savedViews.find((v) => v.id === id);
  if (!v) throw new Error("View not found");
  const { createdAt: _created, updatedAt: _updated, ...draft } = structuredClone(v);
  return draft;
}
export function duplicateViewDraft(id: string): ViewDraft {
  const { id: _id, ...draft } = editViewDraft(id);
  return { ...draft, name: "", description: "", sourceId: id };
}
