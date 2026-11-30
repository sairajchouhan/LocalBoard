/** A due reminder's delivery: Linear files an `issueReminder` notification in the inbox and pushes it, so a reminder that
 *  came due while the app was closed is still there, unread, when it opens. */
import { reminderItem } from "@/shared/inbox-model";
import { actions } from "@/client/state/issue-actions";
import { issueKeyURL } from "@/client/features/issue/issue-urls";
import { inbox } from "@/client/features/inbox/inbox";
import { pushReminder } from "@/client/features/inbox/desktop-notifications";

/** Every open tab's timer delivers the same reminder: the first to file its row also pushes it, once. */
export function deliverReminder(key: string, document?: string) {
  const due = actions.deliverReminder(key, document);
  if (!due) return;
  const row = reminderItem(due, issueKeyURL(key));
  if (inbox.addReminder(row)) pushReminder(row);
}
