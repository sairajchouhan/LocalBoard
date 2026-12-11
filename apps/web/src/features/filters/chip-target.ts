import type { FilterGroup } from "@localboard/shared/view-model";

/**
 * Which filters a filter chip edits: the rule's own home.
 *
 * A rule that lives in the open saved view's filters is the view's rule, so editing its chip changes the view. The chip's value
 * menu mounts without a target (Linear's chip editor and the Add-filter submenu share one value list), and reading the page's
 * filters there wrote a second, temporary rule beside the view's own: both showed, nothing matched, and the view stayed as it was.
 */
export function chipTarget(
  ruleId: string | undefined,
  view: { readonly board: number; readonly filters: FilterGroup } | null | undefined,
  boardId: number,
): "page" | "view" {
  if (!ruleId || !view || view.board !== boardId) return "page";
  return view.filters.children.some((child) => !("children" in child) && child.id === ruleId) ? "view" : "page";
}
