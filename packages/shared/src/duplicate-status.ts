import { statuses } from "./board-catalog";
import { statusType } from "./inbox-model";
import type { Board } from "./issue-model";

/** The status a duplicate closes into: Linear moves it to the team's Duplicate state (startup-root `DCn`), and a Jira workflow
 *  without one has its Canceled (Canceled, Won't Do, Declined). A done-category one first; never a Completed one, as the
 *  duplicate's work was not done. Undefined when the workflow has neither. */
export function duplicateStatus(board: Board | undefined) {
  const closed = (type: string) => {
    const of = statuses(board).filter((s) => statusType(s) === type);
    return of.find((s) => s.category === "done") ?? of[0];
  };
  return closed("Duplicate") ?? closed("Canceled");
}
