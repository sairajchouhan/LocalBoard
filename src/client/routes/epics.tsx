import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/client/components/button";
import { EmptyState } from "@/client/components/empty-state";
import { FindField } from "@/client/components/find-field";
import { Icon } from "@/client/components/icons";
import { Text } from "@/client/components/text";
import { EpicCollection } from "@/client/features/epics/epic-collection";
import { EpicDisplayButton, EpicFilters } from "@/client/features/epics/epic-controls";
import { DEFAULT_EPIC_DISPLAY, epicDisplayKey, parseEpicDisplay } from "@/client/features/epics/epic-display";
import { epicRows, groupEpicRows, visibleEpicRows, type EpicFilter } from "@/client/features/epics/epic-rows";
import { shelveLocalDraft } from "@/client/features/issue/composer-local-draft";
import { PageHeader, SidebarToggle } from "@/client/features/navigation/breadcrumbs";
import { focusNode, useCommand } from "@/client/features/navigation/commands";
import { useBoardIssues } from "@/client/state/board-issues";
import { beginCreate } from "@/client/state/issue-actions";
import { useStore } from "@/client/state/store";
import { useStoredState } from "@/client/state/stored-state";
import { projectChoices } from "@/shared/board-catalog";
import { isEpic } from "@/shared/epics";

export function EpicsScreen() {
  const issues = useStore((s) => s.issues);
  const boards = useStore((s) => s.boards);
  const namespace = useStore((s) => s.namespace);
  const [display, setDisplay] = useStoredState(epicDisplayKey(namespace), parseEpicDisplay, DEFAULT_EPIC_DISPLAY);
  const [filters, setFilters] = useState<EpicFilter[]>([]);
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const links = useRef(new Map<string, HTMLAnchorElement>());
  const findRef = useRef<HTMLInputElement>(null);
  // Stable, so a highlight moving re-renders only the epics it leaves and reaches.
  const register = useCallback((key: string, link: HTMLAnchorElement | null) => {
    if (link) links.current.set(key, link);
    else links.current.delete(key);
  }, []);

  const rows = useMemo(() => epicRows(issues, boards), [issues, boards]);
  const visible = useMemo(() => visibleEpicRows(rows, { display, filters, query }), [rows, display, filters, query]);
  const groups = useMemo(() => groupEpicRows(visible, display), [visible, display]);
  const expandedRows = () => groups.flatMap((group) =>
    display.layout === "board" || display.grouping === "none" || !collapsed.has(group.value) ? group.rows : [],
  );
  useCommand("epics-step", (direction) => {
    const shown = expandedRows();
    const at = shown.findIndex((row) => row.epic.key === highlighted);
    const next = shown[at < 0 ? 0 : Math.max(0, Math.min(shown.length - 1, at + direction))];
    if (next) focusNode(links.current.get(next.epic.key));
    return true;
  });
  useCommand("epics-highlighted", () => highlighted && links.current.has(highlighted) ? highlighted : undefined);
  useCommand("focus-find", () => {
    if (findRef.current) {
      findRef.current.focus();
      findRef.current.select();
    } else setFinding(true);
    return true;
  });
  useLayoutEffect(() => {
    if (finding) focusNode(findRef.current);
  }, [finding]);

  return (
    <section aria-label="Epics" className="absolute inset-0 z-10 flex flex-col bg-panel" data-epics-page="">
      <header className="shrink-0">
        <PageHeader className="gap-1">
          <SidebarToggle />
          <Text as="h2" variant="smallPlus" color="base" className="px-2.5">Epics</Text>
          <NewEpicButton namespace={namespace} />
        </PageHeader>
        <div className="flex min-h-10 items-center gap-2 border-b border-line px-4 py-1.5">
          <Button variant="tab" size="medium" aria-pressed={true} data-active="" className="shrink-0">
            All epics
          </Button>
          <EpicFilters rows={rows} filters={filters} onChange={setFilters} />
          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            <FindField.Presence open={finding}>
              <FindField
                ref={findRef}
                placeholder="Find in view…"
                defaultValue={query}
                onValueChange={setQuery}
                onClose={() => { setFinding(false); setQuery(""); }}
                className="w-36 min-w-0 sm:w-40"
              >
                <FindField.Clear />
              </FindField>
            </FindField.Presence>
            <EpicDisplayButton display={display} onChange={(next) => {
              if (next.grouping !== display.grouping) setCollapsed(new Set());
              setDisplay(next);
            }} />
          </div>
        </div>
      </header>
      {visible.length > 0 ? (
        <EpicCollection
          groups={groups}
          display={display}
          collapsed={collapsed}
          toggleGroup={(key) => {
            const next = new Set(collapsed);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            setCollapsed(next);
          }}
          orderBy={(ordering) => setDisplay({ ...display, ordering, descending: ordering === display.ordering && !display.descending })}
          highlighted={highlighted}
          highlight={setHighlighted}
          register={register}
        />
      ) : (
        <EmptyState icon={<Icon name="layers" size={28} />} title={rows.length ? "No matching epics" : "No epics"} />
      )}
    </section>
  );
}

function NewEpicButton({ namespace }: { namespace: string }) {
  const board = useStore((s) => s.boards.find((b) => b.id === s.board));
  const issues = useBoardIssues(board?.id);
  const typeCatalog = useStore((s) => s.options.types);
  const canEdit = useStore((s) => s.canEdit);
  const typeFor = (projectKey: string) => {
    const types = typeCatalog?.[projectKey];
    if (types) return types.find((type) => type.hierarchyLevel === 1)?.name;
    return issues.find((issue) => issue.project?.key === projectKey && isEpic(issue))?.type;
  };
  const target = board && projectChoices(issues, board)
    .map((project) => ({ board: board.id, project, type: typeFor(project.key) }))
    .find(({ type }) => type !== undefined);
  return (
    <div className="ml-auto shrink-0">
      <Button
        variant="muted"
        size="medium"
        icon={<Icon name="plus" />}
        disabled={!target || !canEdit}
        disabledReason={!target ? "This space has no Epic issue type" : "Local storage is unavailable"}
        onClick={() => {
          if (!target) return;
          shelveLocalDraft(namespace);
          beginCreate({ ...target, title: "" });
        }}
      >
        New epic
      </Button>
    </div>
  );
}
