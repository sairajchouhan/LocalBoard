/**
 * The Epics page (Linear's Projects page, `G` then `P`): one row per epic the mirror holds, read off the epic: its milestones
 * (the fix versions its issues are on), priority, lead (its assignee), target date (its due date) and status with progress. A row opens the epic as its issue page, over this list, so Escape comes back.
 */
import { useMemo, useRef, useState } from "react";
import { Avatar } from "@/client/components/avatar";
import { EmptyState } from "@/client/components/empty-state";
import { EntityIdentifier } from "@/client/components/entity-identifier";
import { DueIcon, Icon, PriorityIcon, ProgressRing, StatusIcon } from "@/client/components/icons";
import { Text } from "@/client/components/text";
import { shortDate } from "@/client/lib/due-date";
import { epicRows, type EpicRow } from "@/client/features/epics/epic-rows";
import { AppLink } from "@/client/features/navigation/app-link";
import { PAGE_HEADER, SidebarToggle } from "@/client/features/navigation/breadcrumbs";
import { useCommand } from "@/client/features/navigation/commands";
import { issueBoardId, statusOf, useStore } from "@/client/state/store";
import { progressOf } from "@/shared/progress";

/** Name, milestone, priority, lead, target date, status: the name takes the rest. */
const COLUMNS = "grid-cols-[minmax(0,1fr)_160px_32px_32px_96px_120px]";

export function EpicsScreen() {
  const issues = useStore((s) => s.issues),
    boards = useStore((s) => s.boards);
  const rows = useMemo(() => epicRows(issues, boards), [issues, boards]);
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const links = useRef(new Map<string, HTMLAnchorElement>());
  // ↑/↓ and J/K step the rows, as on a board; Enter opens the focused one.
  useCommand("epics-step", (direction) => {
    if (!rows.length) return true;
    const at = rows.findIndex((r) => r.epic.key === highlighted);
    const next = rows[at < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, at + direction))]!;
    setHighlighted(next.epic.key);
    links.current.get(next.epic.key)?.focus();
    return true;
  });
  return (
    <section aria-label="Epics" className="absolute inset-0 z-10 flex flex-col bg-panel" data-epics-page="">
      <header className={`${PAGE_HEADER} gap-1`}>
        <SidebarToggle />
        <Text as="h2" variant="smallPlus" color="base" className="px-2.5">
          Epics
        </Text>
        <Text variant="small" color="muted">
          {rows.length}
        </Text>
      </header>
      {rows.length ? (
        <div role="list" aria-label="Epics" className="ui-scroll-stable flex-1 overflow-auto pb-2">
          <div
            aria-hidden="true"
            className={`grid ${COLUMNS} sticky top-0 z-[1] h-9 items-center gap-3 border-b border-line bg-col px-5 text-xs font-medium text-fg-3`}
          >
            <span>Name</span>
            <span>Milestone</span>
            <span title="Priority" />
            <span>Lead</span>
            <span>Target date</span>
            <span>Status</span>
          </div>
          {rows.map((row) => (
            <EpicListRow
              key={row.epic.key}
              row={row}
              highlighted={row.epic.key === highlighted}
              linkRef={(node) => {
                if (node) links.current.set(row.epic.key, node);
                else links.current.delete(row.epic.key);
              }}
              onFocus={() => setHighlighted(row.epic.key)}
            />
          ))}
        </div>
      ) : (
        <EmptyState icon={<Icon name="layers" size={28} />} title="No epics">
          <p>Epics in your spaces show here, with their progress.</p>
        </EmptyState>
      )}
    </section>
  );
}

function EpicListRow({
  row: { epic, progress, milestones },
  highlighted,
  linkRef,
  onFocus,
}: {
  row: EpicRow;
  highlighted: boolean;
  linkRef: (node: HTMLAnchorElement | null) => void;
  onFocus: () => void;
}) {
  const status = statusOf(epic),
    shown = progressOf(progress);
  return (
    <div role="listitem">
      <AppLink
        ref={linkRef}
        // Afresh (`trail: null`): its crumb is its space, and the hidden board's counter doesn't step it.
        to={{ board: issueBoardId(epic), epics: true, selected: epic.key, panel: true, view: "page", trail: null }}
        onFocus={onFocus}
        data-epic-row={epic.key}
        data-selected={highlighted || undefined}
        className={`grid ${COLUMNS} h-11 items-center gap-3 border-b border-line px-5 text-[13px] text-fg outline-none hover:bg-card-hover data-selected:bg-sel`}
      >
        <span className="flex min-w-0 items-center gap-2">
          <span className="flex shrink-0 text-fg-2">
            <Icon name="layers" size={16} />
          </span>
          <span className="truncate font-medium">{epic.summary}</span>
          <EntityIdentifier className="shrink-0 text-xs text-fg-3">{epic.key}</EntityIdentifier>
        </span>
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-fg-2" data-epic-milestones={milestones.length}>
          {milestones[0] ? (
            <>
              <Icon name="milestone" />
              <span className="truncate">{milestones[0].name}</span>
              {milestones.length > 1 && (
                <span className="shrink-0 text-fg-3" title={milestones.map((m) => m.name).join("\n")}>
                  +{milestones.length - 1}
                </span>
              )}
            </>
          ) : null}
        </span>
        <span className="flex justify-center" title={epic.priority ? `Priority: ${epic.priority}` : "No priority"}>
          <PriorityIcon name={epic.priority} />
        </span>
        <span className="flex justify-center" title={epic.assignee ? `Lead: ${epic.assignee.name}` : "No lead"}>
          <Avatar user={epic.assignee ?? null} size={18} />
        </span>
        <span className="flex items-center gap-1.5 text-xs text-fg-2" data-epic-due={epic.due ?? undefined}>
          {epic.due ? (
            <>
              <DueIcon due={epic.due} resolved={epic.resolved} />
              {shortDate(epic.due)}
            </>
          ) : null}
        </span>
        <span className="flex items-center gap-2 text-xs text-fg-2 tabular-nums" data-epic-progress={shown.percent}>
          {status && <StatusIcon status={status} />}
          <ProgressRing value={shown.value} />
          {shown.percent}
        </span>
      </AppLink>
    </div>
  );
}
