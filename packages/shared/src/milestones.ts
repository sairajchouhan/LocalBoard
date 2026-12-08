import { statusById } from "./board-catalog";
import type { Board, Issue, JiraOptions, JiraVersion } from "./issue-model";
import type { Completion } from "./progress";

/** A milestone group's header: its Jira version, when Jira lists it, and how many of its issues are done. */
export type MilestoneSummary = Completion & { version?: JiraVersion };

/** The Jira version a milestone id names, from any project's list. */
export function versionById(options: JiraOptions, id: string): JiraVersion | undefined {
  for (const list of Object.values(options.versions)) {
    const version = list.find((v) => v.id === id);
    if (version) return version;
  }
  return undefined;
}

/**
 * Each milestone group's summary in one pass over `universe`: every issue of the board or page, not only the ones its filters
 * and display options show, so a milestone's progress doesn't move with the view. `$none` counts the issues on no milestone.
 */
export function milestoneSummaries(
  ids: readonly string[],
  universe: readonly Issue[],
  board: Board,
  options: JiraOptions,
): Map<string, MilestoneSummary> {
  const counts = new Map(ids.map((id) => [id, { done: 0, total: 0 }]));
  for (const issue of universe) {
    const done = statusById(board, issue.status)?.category === "done";
    const named = issue.milestones?.length ? issue.milestones.map((m) => m.id) : ["$none"];
    for (const id of named) {
      const count = counts.get(id);
      if (!count) continue;
      count.total++;
      if (done) count.done++;
    }
  }
  return new Map(
    [...counts].map(([id, count]) => {
      const version = id === "$none" ? undefined : versionById(options, id);
      return [id, version ? { ...count, version } : count];
    }),
  );
}
