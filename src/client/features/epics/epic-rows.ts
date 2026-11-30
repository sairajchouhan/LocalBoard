import { issueStatus } from "@/shared/board-catalog";
import { compareText } from "@/shared/compare";
import { epicOf, isEpic } from "@/shared/epics";
import type { Board, Issue } from "@/shared/issue-model";
import type { Completion } from "@/shared/progress";
import { subIssueCount } from "@/client/features/issue/sub-issue-model";

/** One row of the Epics page (Linear's project list): the epic, whether it is done, its progress over every issue under it,
 *  and the milestones (fix versions) those issues are on. */
export type EpicRow = { epic: Issue; done: boolean; progress: Completion; milestones: { id: string; name: string }[] };

/** Every epic the mirror holds, open ones first, each part by title. Progress counts what the epic's Sub-issues section lists at
 *  every level, as its hover card does. */
export function epicRows(issues: ReadonlyMap<string, Issue>, boards: readonly Board[]): EpicRow[] {
  const lookup = (key: string) => issues.get(key);
  const milestones = new Map<string, Map<string, { id: string; name: string }>>();
  for (const issue of issues.values()) {
    if (!issue.milestones?.length || isEpic(issue)) continue;
    const epic = epicOf(issue, lookup);
    if (!epic) continue;
    const named = milestones.get(epic) ?? new Map<string, { id: string; name: string }>();
    milestones.set(epic, named);
    for (const m of issue.milestones) named.set(m.id, m);
  }
  return [...issues.values()]
    .filter(isEpic)
    .map((epic) => ({
      epic,
      done: issueStatus(boards, epic)?.category === "done",
      progress: subIssueCount(issues, boards, epic.key, "descendants") ?? { done: 0, total: 0 },
      milestones: [...(milestones.get(epic.key)?.values() ?? [])],
    }))
    .sort((a, b) => Number(a.done) - Number(b.done) || compareText(a.epic.summary, b.epic.summary));
}
