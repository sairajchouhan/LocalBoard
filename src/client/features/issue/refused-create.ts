import { normalizeDocument } from "@/shared/document";
import type { IssueDraft } from "@/shared/issue-model";
import { actions, beginCreate } from "@/client/state/issue-actions";
import { refusedSelectionCreate } from "@/client/state/selection-create";
import { get, subscribe } from "@/client/state/store";
import { shelveLocalDraft } from "./composer-local-draft";

export function restoreSelection(key: string) {
  const selection = refusedSelectionCreate(key);
  const doc = selection && get().full.get(selection.source)?.fields.description;
  if (selection && doc) actions.description(selection.source, selection.restore(normalizeDocument(doc)));
}

/** Opens the composer with `draft` now, or once no dialog is open. A draft kept from an earlier composer goes to the drafts
 *  list first, so neither is lost. */
export function reopenComposer(draft: IssueDraft) {
  if (!get().overlay) {
    shelveLocalDraft(get().namespace);
    beginCreate(draft);
    return;
  }
  const stop = subscribe(() => {
    if (get().overlay) return;
    stop();
    // A turn later, once the closed dialog is gone and a closing composer has written its draft.
    setTimeout(() => reopenComposer(draft));
  });
}
