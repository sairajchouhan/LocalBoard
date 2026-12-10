import { useState, type FormEvent } from "react";
import type { Board, Sprint } from "@localboard/shared/issue-model";
import type { SprintCommand, SprintDestination } from "@localboard/shared/jira-ops";
import { ActionMenu, type ActionEntry } from "../../components/action-menu";
import { Button, IconButton } from "../../components/button";
import { Dialog } from "../../components/dialog";
import { Icon } from "../../components/icons";
import { queueSprintWrite } from "../../state/browser-outbox";
import { useStore } from "../../state/store";

type Action = SprintCommand["action"];
const labels: Record<Action, string> = {
  create: "Create sprint",
  edit: "Edit sprint",
  start: "Start sprint",
  complete: "Complete sprint",
  delete: "Delete sprint",
};

export function CreateSprint({ board }: { board: Board }) {
  const writable = useStore((s) => s.writable);
  const [open, show] = useState(false);
  if (!writable) return null;
  return (
    <>
      <Button variant="secondary" size="medium" icon={<Icon name="plus" />} onClick={() => show(true)}>Create sprint</Button>
      {open && <SprintDialog board={board} action="create" close={() => show(false)} />}
    </>
  );
}

export function SprintActions({ board, sprint }: { board: Board; sprint: Sprint }) {
  const writable = useStore((s) => s.writable);
  const [menu, openMenu] = useState<HTMLElement | null>(null);
  const [dialog, openDialog] = useState<Exclude<Action, "create"> | null>(null);
  if (!writable || sprint.originBoardId !== board.id) return null;
  const entries = (actions: Exclude<Action, "create">[]): ActionEntry[] => actions.map((action) => ({
    name: labels[action],
    run: () => { openMenu(null); openDialog(action); },
  }));
  return (
    <>
      <IconButton label={`Options for ${sprint.name}`} variant="muted" size="small" className="ml-auto shrink-0"
        onClick={(event) => openMenu(event.currentTarget)}>
        <Icon name="dots" />
      </IconButton>
      {menu && <ActionMenu label={`Options for ${sprint.name}`} anchor={menu} close={() => openMenu(null)}
        entries={entries(sprint.state === "future" ? ["edit", "start", "delete"] : sprint.state === "active" ? ["edit", "complete"] : ["edit"])} />}
      {dialog && <SprintDialog board={board} action={dialog} sprint={sprint} close={() => openDialog(null)} />}
    </>
  );
}

const inputClass = "rounded border border-line bg-app px-2 py-1.5 text-fg-1";
function localTime(value?: string) {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
const toIso = (value: string) => value ? new Date(value).toISOString() : undefined;

function SprintDialog({ board, action, sprint, close }: {
  board: Board; close: () => void;
} & ({ action: "create"; sprint?: undefined } | { action: Exclude<Action, "create">; sprint: Sprint })) {
  const [name, setName] = useState(sprint?.name ?? "");
  const [goal, setGoal] = useState(sprint?.goal ?? "");
  const [start, setStart] = useState(() => localTime(sprint?.startDate ?? (action === "start" ? new Date().toISOString() : undefined)));
  const [end, setEnd] = useState(() => localTime(sprint?.endDate ?? (action === "start" ? new Date(Date.now() + 14 * 86_400_000).toISOString() : undefined)));
  const [next, setNext] = useState("backlog");
  const [nextName, setNextName] = useState("");
  const [error, setError] = useState("");
  const label = labels[action];
  const details = action === "create" || action === "edit";
  const dates = action === "start" || (details && sprint?.state !== "closed");
  const requiredDates = action === "start";
  const future = board.sprints?.filter((item) => item.state === "future" && item.originBoardId === board.id) ?? [];
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const startDate = toIso(start), endDate = toIso(end);
    if (dates && startDate && endDate && Date.parse(endDate) <= Date.parse(startDate)) {
      setError("End date must be after the start date.");
      return;
    }
    let command: SprintCommand;
    switch (action) {
      case "create":
        if (!name.trim()) return;
        command = { action, details: { name: name.trim(), goal, startDate, endDate } };
        break;
      case "edit":
        if (!name.trim()) return;
        command = { action, id: sprint.id, details: { name: name.trim(), goal, startDate, endDate } };
        break;
      case "start":
        if (!startDate || !endDate) return;
        command = { action, id: sprint.id, startDate, endDate };
        break;
      case "complete": {
        if (next === "new" && !nextName.trim()) return;
        const destination: SprintDestination = next === "new" ? { kind: "new", name: nextName.trim() }
          : next === "backlog" ? { kind: "backlog" } : { kind: "sprint", id: Number(next) };
        command = { action, id: sprint.id, destination };
        break;
      }
      case "delete":
        command = { action, id: sprint.id };
    }
    queueSprintWrite(board.id, command);
    close();
  };
  return (
    <Dialog label={label} close={close} width={480}>
      <Dialog.Header><Dialog.Title>{label}</Dialog.Title><Dialog.Close /></Dialog.Header>
      <form onSubmit={submit}>
        <Dialog.Body className="grid gap-3 text-[13px]">
          {details && <>
            <label className="grid gap-1">Name<input data-autofocus required className={inputClass} value={name} onChange={(e) => setName(e.currentTarget.value)} /></label>
            <label className="grid gap-1">Goal<textarea rows={3} className={inputClass} value={goal} onChange={(e) => setGoal(e.currentTarget.value)} /></label>
          </>}
          {dates && <div className="grid gap-2 sm:grid-cols-2">
            <label className="grid gap-1">Start date<input type="datetime-local" required={requiredDates} className={inputClass} value={start} onChange={(e) => setStart(e.currentTarget.value)} /></label>
            <label className="grid gap-1">End date<input type="datetime-local" required={requiredDates} className={inputClass} value={end} onChange={(e) => setEnd(e.currentTarget.value)} /></label>
          </div>}
          {action === "complete" && <>
            <label className="grid gap-1">Move incomplete issues to
              <select data-autofocus className={inputClass} value={next} onChange={(e) => setNext(e.currentTarget.value)}>
                <option value="backlog">Backlog</option>
                {future.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                <option value="new">New sprint</option>
              </select>
            </label>
            {next === "new" && <label className="grid gap-1">New sprint name<input required className={inputClass} value={nextName} onChange={(e) => setNextName(e.currentTarget.value)} /></label>}
          </>}
          {action === "delete" && <p>Delete {sprint.name}? Its issues will return to the backlog.</p>}
          {error && <p role="alert" className="text-red-400">{error}</p>}
        </Dialog.Body>
        <Dialog.Footer>
          <Button variant="secondary" type="button" onClick={close}>Cancel</Button>
          <Button variant={action === "delete" ? "dangerous" : "primary"} type="submit">{label}</Button>
        </Dialog.Footer>
      </form>
    </Dialog>
  );
}
