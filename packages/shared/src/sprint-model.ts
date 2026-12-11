import type { Board, Issue, Sprint } from "./issue-model";
import { statusById } from "./board-catalog";
import { boardEstimate } from "./view-model";

/**
 * Sprints drawn as Linear draws cycles: a status word, an arrow date range, Scope / Started / Completed totals in the board's
 * estimate (story points) or in issues, the burn-up graph's series and an upcoming sprint's share of the team's capacity.
 * Done is Jira's rule for completing a sprint: the board's last column (jira-sprint-writes.ts `incompleteIssues`).
 */

const DAY = 86_400_000;
const MONTH_DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const MONTH_DAY_YEAR = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

/** "Dec 5", with the year only outside `now`'s year. */
export function sprintDay(value: string, now: number) {
  const date = new Date(value);
  return (date.getFullYear() === new Date(now).getFullYear() ? MONTH_DAY : MONTH_DAY_YEAR).format(date);
}
/**
 * Linear's cycle range, "Dec 5 → Dec 19"; a closed sprint ends on the day it was completed, unless it was completed before
 * it started (a sprint started ahead of its planned dates): its planned range then, never one that runs backwards.
 */
export function sprintRange(sprint: Sprint, now: number): string | undefined {
  const completed = sprint.completeDate && (!sprint.startDate || Date.parse(sprint.completeDate) >= Date.parse(sprint.startDate))
    ? sprint.completeDate
    : undefined;
  const end = sprint.state === "closed" ? (completed ?? sprint.endDate) : sprint.endDate;
  if (!sprint.startDate && !end) return undefined;
  const from = sprint.startDate ? sprintDay(sprint.startDate, now) : "";
  return end ? `${from} → ${sprintDay(end, now)}`.trim() : from;
}

/** Whole days until an active sprint's end, negative once it is overdue. */
export function daysLeft(sprint: Sprint, now: number): number | undefined {
  if (sprint.state !== "active" || !sprint.endDate) return undefined;
  const left = Date.parse(sprint.endDate) - now;
  // Whole days overdue: a sprint that ended 7.3 days ago is 7 days overdue, and one that ended an hour ago is 1.
  return left >= 0 ? Math.ceil(left / DAY) : -Math.max(1, Math.floor(-left / DAY));
}

/** Linear's cycle status words: Current, Upcoming for the next one and Planned after it, Completed. */
export function sprintStatus(board: Pick<Board, "sprints">, sprint: Sprint): "Current" | "Upcoming" | "Planned" | "Completed" {
  if (sprint.state === "active") return "Current";
  if (sprint.state === "closed") return "Completed";
  return board.sprints?.find(({ state }) => state === "future")?.id === sprint.id ? "Upcoming" : "Planned";
}

/** The sprint picker's rows, one list for every picker: Linear's "No cycle" first (Jira's backlog), then open sprints. */
export const NO_SPRINT = "No sprint";
export function sprintChoices(board: Pick<Board, "sprints">) {
  const open = board.sprints?.filter(({ state }) => state !== "closed") ?? [];
  open.sort((a, b) => (a.state === b.state ? 0 : a.state === "active" ? -1 : 1));
  return [{ id: null, name: NO_SPRINT, sprint: undefined }, ...open.map((sprint) => ({ id: sprint.id, name: sprint.name, sprint }))];
}

/** Jira's rule for a sprint's dates: its end must come after its start. The message a dialog shows while they break it. */
export const sprintDateError = (start?: string, end?: string) =>
  start && end && Date.parse(end) <= Date.parse(start) ? "End date must be after the start date." : undefined;

/** Jira's limit on a sprint's name. */
export const SPRINT_NAME_MAX = 255;

const doneStatuses = (board: Board) => new Set(board.columns.at(-1)?.statuses.map(({ id }) => id));
const closedAt = (sprint: Sprint) => Date.parse(sprint.completeDate ?? sprint.endDate ?? "");

/** An issue's place in a sprint. A closed sprint is read as it was when completed: an issue finished after that (it rolled
 *  over unfinished) is not completed in it. */
export function sprintProgress(board: Board, sprint: Sprint, issue: Issue): "completed" | "started" | "todo" {
  const done = doneStatuses(board).has(issue.status);
  const category = statusById(board, issue.status)?.category ?? issue.jiraStatus?.category;
  if (done && sprint.state !== "closed") return "completed";
  if (done) {
    const closed = closedAt(sprint);
    const resolved = issue.resolved ? Date.parse(issue.resolved) : NaN;
    const later = board.sprints?.some(({ id, state, startDate }) =>
      id !== sprint.id && issue.sprintIds?.includes(id) && (state !== "closed" || Date.parse(startDate ?? "") > Date.parse(sprint.startDate ?? "")));
    if (Number.isFinite(resolved) && Number.isFinite(closed) ? resolved <= closed + 60_000 : !later) return "completed";
    return "started";
  }
  return category === "indeterminate" || category === "done" ? "started" : "todo";
}

export type SprintTotals = { unit: "points" | "issues"; scope: number; started: number; completed: number; issues: number };
/** One issue's weight: its board estimate in points, or one issue on a board without estimation. */
const weight = (board: Board, issue: Issue) => (board.estimation ? boardEstimate(issue, board) ?? 0 : 1);
export const inSprint = (sprint: Sprint, issues: readonly Issue[]) => issues.filter((issue) => issue.sprintIds?.includes(sprint.id));

export function sprintTotals(board: Board, sprint: Sprint, issues: readonly Issue[]): SprintTotals {
  const totals: SprintTotals = { unit: board.estimation ? "points" : "issues", scope: 0, started: 0, completed: 0, issues: 0 };
  for (const issue of inSprint(sprint, issues)) {
    const w = weight(board, issue);
    const place = sprintProgress(board, sprint, issue);
    totals.issues++;
    totals.scope += w;
    if (place === "completed") totals.completed += w;
    else if (place === "started") totals.started += w;
  }
  return totals;
}
export const percent = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

export type BurnUp = {
  /** Midnight of each day from the start day to the end day. */
  days: number[];
  weekend: boolean[];
  /** Per day, through today (or the day it was completed): the sprint's scope, its completed work and its started work. */
  scope: number[];
  completed: number[];
  started: number[];
  /** Linear's dotted target: the final scope spread evenly over the working days, flat over weekends. */
  target: number[];
  max: number;
};
const midnight = (time: number) => {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
};
/**
 * The burn-up graph's series. Jira mirrors no sprint scope history, so scope counts an issue from its creation (or from the
 * start, for older issues): an issue moved in mid-sprint shows from the start. Completed counts from Jira's resolution date,
 * started from the issue's start date.
 */
export function burnUp(board: Board, sprint: Sprint, issues: readonly Issue[], now: number): BurnUp | undefined {
  if (!sprint.startDate || !sprint.endDate) return undefined;
  const first = midnight(Date.parse(sprint.startDate));
  const last = midnight(Date.parse(sprint.endDate));
  if (!(last >= first)) return undefined;
  const days: number[] = [];
  for (let day = first; day <= last; day = midnight(day + DAY + 3_600_000)) days.push(day);
  const weekend = days.map((day) => [0, 6].includes(new Date(day).getDay()));
  const until = sprint.state === "closed" ? closedAt(sprint) : now;
  const members = inSprint(sprint, issues).map((issue) => {
    const place = sprintProgress(board, sprint, issue);
    const created = issue.created ? Date.parse(issue.created) : -Infinity;
    const resolved = place === "completed" && issue.resolved ? Date.parse(issue.resolved) : place === "completed" ? first : Infinity;
    const started = place === "todo" ? Infinity : issue.started ? Date.parse(issue.started) : place === "started" ? first : resolved;
    return { w: weight(board, issue), created, resolved, started };
  });
  const scope: number[] = [], completed: number[] = [], started: number[] = [];
  for (const day of days) {
    if (day > until) break;
    const end = Math.min(day + DAY, until);
    let s = 0, c = 0, st = 0;
    for (const m of members) {
      if (m.created < end) s += m.w;
      if (m.resolved < end) c += m.w;
      else if (m.started < end) st += m.w;
    }
    scope.push(s); completed.push(c); started.push(st);
  }
  const total = members.reduce((sum, m) => sum + m.w, 0);
  // A day's step toward the target is the working day before it; weekend days add nothing.
  const steps = days.map((_, i) => (i > 0 && !weekend[i - 1] ? 1 : 0));
  const working = steps.reduce<number>((sum, step) => sum + step, 0);
  let done = 0;
  const target = steps.map((step) => ((done += step), working ? (total * done) / working : total));
  return { days, weekend, scope, completed, started, target, max: Math.max(total, ...scope, 1) };
}

/**
 * Linear's capacity: the mean completed work of the board's last three completed sprints. A sprint that completed nothing
 * carries no throughput to measure against: counting it drags the mean to near zero and turns a normal scope into a
 * four-digit share of capacity (QA: "2400% of capacity"). Undefined without a sprint that completed work.
 */
export function sprintCapacity(board: Board, issues: readonly Issue[]): number | undefined {
  const recent = (board.sprints ?? [])
    .filter(({ state, originBoardId }) => state === "closed" && originBoardId === board.id)
    .map((sprint) => ({ sprint, completed: sprintTotals(board, sprint, issues).completed }))
    .filter(({ completed }) => completed > 0)
    .sort((a, b) => closedAt(b.sprint) - closedAt(a.sprint))
    .slice(0, 3);
  if (!recent.length) return undefined;
  return recent.reduce((sum, { completed }) => sum + completed, 0) / recent.length;
}
