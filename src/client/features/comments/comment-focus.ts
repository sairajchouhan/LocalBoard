/**
 * The comment currently under keyboard focus, so the `r` shortcut replies to it (Linear's focused comment,
 * `useThreadReplyCollapse.BnvQNb2D.js` "Reply to comment") instead of focusing the issue's comment box ("Add comment").
 * A module value, read by the shortcut at key-press time: focus changes are too frequent for the store, and the shortcut
 * only needs the last focused comment, not a subscription.
 */
let current: string | null = null;

/** Sets the focused comment id; null clears it. Called from a document-level `focusin` listener in CommentThreads. */
export function setFocusedComment(id: string | null) {
  current = id;
}

/** The id of the comment under focus, or null when none is. */
export const focusedComment = () => current;
