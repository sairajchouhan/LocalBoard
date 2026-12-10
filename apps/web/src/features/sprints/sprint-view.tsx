import { useMemo } from "react";
import type { Board, Issue, Sprint } from "@localboard/shared/issue-model";
import { statusById } from "@localboard/shared/board-catalog";
import { boardEstimate, sprintScope } from "@localboard/shared/view-model";
import { Button } from "../../components/button";
import { Icon } from "../../components/icons";
import { useStore } from "../../state/store";
import { CreateSprint, SprintActions } from "./sprint-controls";
import { navigate } from "../navigation/app-navigation";

const dayMs = 86_400_000;
const dateText = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });

export function openSprint(board: number, sprint: Sprint) {
  navigate({ board, scope: sprintScope(sprint.id), selected: null, panel: false });
}

export function SprintDates({ sprint }: { sprint: Sprint }) {
  const { startDate, endDate, completeDate } = sprint;
  return (
    <span className="flex flex-wrap gap-x-2 tabular-nums">
      {startDate && <time dateTime={startDate}>{dateText.format(new Date(startDate))}</time>}
      {endDate && <span>– <time dateTime={endDate}>{dateText.format(new Date(endDate))}</time></span>}
      {completeDate && <span>Completed <time dateTime={completeDate}>{dateText.format(new Date(completeDate))}</time></span>}
      {!startDate && !endDate && !completeDate && <span>No dates</span>}
    </span>
  );
}

function totals(board: Board, issues: Issue[], sprint: Sprint) {
  const counts = { done: 0, started: 0, todo: 0, points: 0 };
  const done = new Set(board.columns.at(-1)?.statuses.map(({ id }) => id));
  for (const issue of issues) {
    if (!issue.sprintIds?.includes(sprint.id)) continue;
    const category = statusById(board, issue.status)?.category ?? issue.jiraStatus?.category;
    if (done.has(issue.status)) counts.done++;
    else if (category === "indeterminate" || category === "done") counts.started++;
    else counts.todo++;
    counts.points += boardEstimate(issue, board) ?? 0;
  }
  return counts;
}

export function SprintSummary({ board, sprint, issues, clickable = false }: {
  board: Board; sprint: Sprint; issues: Issue[]; clickable?: boolean;
}) {
  const clock = useStore((s) => s.clock);
  const counts = useMemo(() => totals(board, issues, sprint), [board, issues, sprint]);
  const count = counts.done + counts.started + counts.todo;
  // oxlint-disable-next-line react/purity -- clock re-renders the remaining time, including when the view opens.
  const now = Math.max(clock, Date.now());
  const remaining = sprint.state === "active" && sprint.endDate ? Date.parse(sprint.endDate) - now : undefined;
  const days = remaining === undefined ? 0 : Math.abs(Math.ceil(remaining / dayMs));
  return (
    <article className="flex min-w-0 flex-col gap-2 rounded-md border border-line bg-panel px-4 py-3">
      <div className="flex items-center gap-2">
        <Icon name="clock" />
        {clickable ? (
          <Button variant="link" size="small" onClick={() => openSprint(board.id, sprint)}>{sprint.name}</Button>
        ) : <h2 className="text-[13px] font-semibold text-fg-1">{sprint.name}</h2>}
        {remaining !== undefined && (
          <span className={remaining < 0 ? "text-[12px] text-red-400" : "text-[12px] text-fg-3"}>
            {days} {days === 1 ? "day" : "days"} {remaining < 0 ? "overdue" : "left"}
          </span>
        )}
        <SprintActions board={board} sprint={sprint} />
      </div>
      <div className="flex flex-wrap gap-x-3 text-[12px] text-fg-3">
        <SprintDates sprint={sprint} />
        <span>{count} {count === 1 ? "issue" : "issues"}</span>
        {board.estimation && <span>{counts.points} {board.estimation.name.toLowerCase()}</span>}
      </div>
      {sprint.goal && <p className="whitespace-pre-wrap text-[12px] text-fg-2">{sprint.goal}</p>}
      {sprint.state !== "future" && (
        <div className="grid gap-2 text-[12px] text-fg-3">
          <div role="progressbar" aria-label={`${sprint.name} progress`} aria-valuenow={counts.done} aria-valuemin={0} aria-valuemax={Math.max(1, count)} className="flex h-1 overflow-hidden rounded bg-col">
            <div style={{ flexGrow: counts.done }} className="bg-emerald-500" />
            <div style={{ flexGrow: counts.started }} className="bg-amber-400" />
            <div style={{ flexGrow: counts.todo }} />
          </div>
          <span>{counts.done} done · {counts.started} in progress · {counts.todo} to do</span>
        </div>
      )}
    </article>
  );
}

const SECTIONS = [
  ["active", "Current"],
  ["future", "Upcoming"],
  ["closed", "Past"],
] as const;

export function SprintCatalog({ board, issues }: { board: Board; issues: Issue[] }) {
  return (
    <div className="ui-scroll-stable grid w-full content-start gap-6 overflow-auto p-5">
      <div className="flex justify-end"><CreateSprint board={board} /></div>
      {!board.sprints?.length && <p className="text-sm text-fg-3">No sprints yet.</p>}
      {SECTIONS.map(([state, label]) => {
        const sprints = board.sprints?.filter((sprint) => sprint.state === state) ?? [];
        if (state === "closed") sprints.sort((a, b) => (b.completeDate ?? b.endDate ?? "").localeCompare(a.completeDate ?? a.endDate ?? ""));
        if (!sprints.length) return null;
        return (
          <section key={state} aria-label={`${label} sprints`}>
            <h2 className="mb-2 text-[13px] font-semibold text-fg-2">{label}</h2>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {sprints.map((sprint) => <SprintSummary key={sprint.id} board={board} sprint={sprint} issues={issues} clickable />)}
            </div>
          </section>
        );
      })}
    </div>
  );
}
