import { useSyncExternalStore } from "react";
import { useStore } from "../../state/store";

/** Linear's `alwaysCollapsed`: from 768px (where the sidebar stops being an overlay) up to 880px it is always collapsed. */
const NARROW = "(min-width: 768px) and (max-width: 879.98px)";
const media = () => (typeof matchMedia === "function" ? matchMedia(NARROW) : null);
export const isSidebarNarrow = () => media()?.matches ?? false;
const subscribe = (onChange: () => void) => {
  const list = media();
  list?.addEventListener("change", onChange);
  return () => list?.removeEventListener("change", onChange);
};
export const useSidebarNarrow = () => useSyncExternalStore(subscribe, isSidebarNarrow, () => false);
/** Whether the sidebar is collapsed: by the user, or by a window too narrow for it. */
export function useSidebarCollapsed() {
  const hidden = useStore((s) => s.sidebarHidden);
  return useSidebarNarrow() || hidden;
}
