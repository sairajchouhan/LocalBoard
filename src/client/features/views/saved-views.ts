/** Saved-view actions keep the open route, browser favorites, and saved filters in step. */
import { get, set, useStore } from "@/client/state/store";
import { navigate, openAllIssues, clearOverlay } from "@/client/features/navigation/app-navigation";
import { savedViewData } from "./saved-view-data";
import { rememberViewDetails } from "@/client/state/browser-preferences";
import { favoritesWithout, liveFavorites } from "@/client/features/navigation/favorites";
import { canMergeOverlay, mergeFilters, MERGE_CONFLICT, type ViewDraft } from "@/shared/saved-view-model";
export const useActiveView = () =>
  useStore((s) => s.savedViews.find((v) => v.id === s.activeViewId) ?? null);
export const activeView = () =>
  get().savedViews.find((v) => v.id === get().activeViewId) ?? null;
export const useOverlayFilters = () => useStore((s) => s.overlayFilters);
export const useSavedViews = () => useStore((s) => s.savedViews);
export const useEffectiveMine = () =>
  useStore((s) => s.mine || !!s.savedViews.find((v) => v.id === s.activeViewId)?.mine);

export async function refreshSavedViews() {
  const savedViews = await savedViewData.refresh();
  if (!savedViews) return;
  set({ savedViews, favorites: liveFavorites(savedViews) });
  if (get().activeViewId && !savedViews.some((v) => v.id === get().activeViewId))
    navigate({ board: get().board });
}
export async function createSavedView(draft: ViewDraft): Promise<string> {
  const view = await savedViewData.create(draft);
  if (view.kind === "custom") rememberViewDetails(view.id, true);
  set({ savedViews: [...get().savedViews.filter((v) => v.id !== view.id), view] });
  return view.id;
}
export async function saveViewDraft(draft: ViewDraft): Promise<string> {
  return draft.id ? savedViewData.update(draft.id, draft) : createSavedView(draft);
}
export async function deleteSavedView(id: string) {
  await savedViewData.remove(id);
  rememberViewDetails(id, false);
  if (get().activeViewId === id) openAllIssues(get().board);
  set({
    savedViews: get().savedViews.filter((v) => v.id !== id),
    favorites: favoritesWithout(`view:${id}`),
  });
}
export async function saveOverlayToView() {
  const v = get().savedViews.find((v) => v.id === get().activeViewId);
  if (!v) return;
  if (!canMergeOverlay(v.filters, get().overlayFilters)) throw new Error(MERGE_CONFLICT);
  await savedViewData.update(v.id, {
    filters: mergeFilters(v.filters, get().overlayFilters),
  });
  clearOverlay();
}
