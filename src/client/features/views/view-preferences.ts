import { isMyIssues } from "@/client/features/navigation/navigation";
import { get, useStore } from "@/client/state/store";
import { useSearchText } from "@/client/state/search-text";
import { defaultPreferences, hasContentFilter, hasEstimates } from "@/shared/view-model";
import { useMemo } from "react";

type State = ReturnType<typeof get>;
const fallback = defaultPreferences();
/** My issues uses its own preference key when it is the current view. */
export const boardPreferenceKey = (s: State, board: number) =>
  board === s.board && isMyIssues(s) ? 0 : board;
export const storedViewPreferences = (s: State, board: number) =>
  s.preferences[boardPreferenceKey(s, board)] ?? fallback;
const edited = (s: State, board: number) =>
  (board === s.board ? s.viewPreferences : null) ?? storedViewPreferences(s, board);
const effective = (s: State, board: number) =>
  (board === s.board ? s.effectiveViewPreferences : null) ?? storedViewPreferences(s, board);

/** The settings the view controls show and edit. Inside a saved view, `filters` is only its overlay. */
export const viewSettings = (board: number, s = get()) => edited(s, board);
export const useViewSettings = (board: number) => useStore((s) => edited(s, board));
/** The settings the issues are selected with. Inside a saved view, `filters` is its base AND its overlay. */
export const effectiveSettings = (board: number) => effective(get(), board);
export function useEffectiveSettings(board: number) {
  const settings = useStore((s) => effective(s, board));
  const finding = useStore((s) => s.board === board && (s.findInView || !!s.query));
  const usesText = finding || hasContentFilter(settings.filters);
  // Only a view using text needs to recompute when that text arrives.
  const loaded = useSearchText(usesText).status === "ready";
  return useMemo(() => loaded ? { ...settings } : settings, [settings, loaded]);
}
/** Whether the issues a board shows carry estimates: My issues shows every board's. */
const estimates = (s: State, board: number) => hasEstimates(s.issues, board === s.board && isMyIssues(s) ? undefined : board);
export const boardHasEstimates = (board: number) => estimates(get(), board);
export const useBoardHasEstimates = (board: number) => useStore((s) => estimates(s, board));
