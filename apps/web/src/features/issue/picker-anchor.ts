/**
 * Which element a property picker opens beside, and so the element a close hands focus back to.
 *
 * The picker a shortcut opens belongs to the field the shortcut names, not to whatever holds focus: after Priority's
 * picker closes, focus rests on priority's button, and Labels must still open beside the Labels row (Escape then returns
 * there, as Linear's does). A label chip is the one exception: Linear opens the label menu beside the chip the user is on.
 */
export type PropertyFocus = {
  /** The focused element is a label chip (`[data-label-chip]`). */
  readonly labelChip: boolean;
  /** The field whose property row (`#prop-<field>`) itself holds focus, if one does. */
  readonly row: string | null;
};

/** Whether `field`'s picker should open beside the focused element rather than its own property row. */
export function anchorsField(field: string, focus: PropertyFocus | null): boolean {
  if (!focus) return false;
  if (field === "labels" && focus.labelChip) return true;
  return focus.row === field;
}
