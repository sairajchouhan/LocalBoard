import type { PropertyEntries, PropertyPoll, SyncHealth } from "@/shared/property-poll";
import { ISSUE_BATCH_SIZE } from "@/shared/issue-boot";
import { projectProperty } from "./issue-projection";
import type { IssueStore } from "./issue-store";

type BootSelection = { board: number; visible: (status: string) => boolean; keys: ReadonlySet<string> };
type SnapshotRow = ReturnType<IssueStore["propertyRows"]>[number];
type BootRow = {
  key: string;
  boards: number[];
  value:
    | { kind: "row"; row: SnapshotRow }
    | { kind: "json"; json: string; status: string; progress: ReturnType<typeof projectProperty>["status"] };
};
type IssueList = { revision: number; body: string };

function bootIssue(row: BootRow) {
  if (row.value.kind === "row") {
    const { entry, status: progress } = projectProperty(row.value.row);
    const { errors: _errors, description: _description, commentText: _comments, ...issue } = entry;
    row.value = { kind: "json", json: JSON.stringify(issue), status: issue.status, progress };
  }
  return row.value;
}

/** Revision and rows are read together in one SQLite snapshot. Progress follows the same changed keys as the feed. */
export function propertyFeed(
  { store, read, boards, pending, sync, onBootCache }: {
    store: IssueStore;
    read: <T>(run: () => T) => T;
    boards: () => readonly number[];
    pending: () => number;
    sync: () => SyncHealth;
    onBootCache?: (hit: boolean) => void;
  },
) {
  let countedThrough = 0;
  let cachedBoot: { revision: number; rows: BootRow[]; list?: IssueList } | undefined;
  let configuredRows: { revision: number; rows: SnapshotRow[] } | undefined;
  const counts = { pending: 0, error: 0, complete: 0 };
  const statusByKey = new Map<string, ReturnType<typeof projectProperty>["status"]>();
  function count(key: string, status?: ReturnType<typeof projectProperty>["status"]) {
    const previous = statusByKey.get(key);
    if (previous) counts[previous]--;
    if (status) {
      statusByKey.set(key, status);
      counts[status]++;
    } else statusByKey.delete(key);
  }
  const progress = () => ({
    total: statusByKey.size,
    pending: Math.max(pending(), counts.pending),
    completed: counts.complete + counts.error,
    errors: counts.error,
  });
  function snapshot(revision: number, rows = store.propertyRows(boards())): PropertyEntries {
    statusByKey.clear();
    counts.pending = counts.error = counts.complete = 0;
    const entries = Object.fromEntries(rows.map((row) => {
      const { entry, status } = projectProperty(row);
      count(row.key, status);
      return [row.key, entry];
    }));
    countedThrough = revision;
    return entries;
  }
  const boot = () => read(() => {
    const { revision } = store.revision();
    if (cachedBoot?.revision === revision) {
      onBootCache?.(true);
      return cachedBoot;
    }
    // Capture immutable rows and membership under the cursor. Project only the first board before sending its frame.
    const snapshotRows = configuredRows?.revision === revision ? configuredRows.rows : store.propertyRows(boards());
    configuredRows = undefined;
    const rows: BootRow[] = snapshotRows.map((row) => ({
      key: row.key, boards: row.boards, value: { kind: "row", row },
    }));
    cachedBoot = { revision, rows };
    onBootCache?.(false);
    return cachedBoot;
  });
  return {
    configure() {
      cachedBoot = undefined;
      store.setRevisionBoards(boards());
      read(() => {
        const { revision } = store.revision();
        const rows = store.propertyRows(boards());
        snapshot(revision, rows);
        // Boot can reuse the rows read to initialize progress while this revision is still current.
        configuredRows = { revision, rows };
      });
    },
    revision: () => store.revision().revision,
    issues(): IssueList {
      const current = boot();
      if (current.list) return current.list;
      statusByKey.clear();
      counts.pending = counts.error = counts.complete = 0;
      const issues = current.rows.map((row) => {
        const { json, progress } = bootIssue(row);
        count(row.key, progress);
        return json;
      });
      countedThrough = current.revision;
      return current.list = { revision: current.revision, body: `[${issues.join(",")}]` };
    },
    streamIssues({ board, visible, keys }: BootSelection) {
      const { revision, rows } = boot();
      function* frames() {
        const first: string[] = [], rest: BootRow[] = [];
        for (const row of rows) {
          if (keys.has(row.key) || (row.boards.includes(board) && visible(bootIssue(row).status)))
            first.push(bootIssue(row).json);
          else rest.push(row);
        }
        yield `{"kind":"initial","total":${rows.length},"issues":[${first.join(",")}]}\n`;
        for (let offset = 0; offset < rest.length; offset += ISSUE_BATCH_SIZE) {
          const batch = rest.slice(offset, offset + ISSUE_BATCH_SIZE).map((row) => bootIssue(row).json);
          yield `{"kind":"batch","issues":[${batch.join(",")}]}\n`;
        }
      }
      return { revision, frames: frames() };
    },
    poll: (after = 0): PropertyPoll => read(() => {
      const { revision, minRevision } = store.revision();
      const health = sync();
      if (!Number.isSafeInteger(after) || after < minRevision || after > revision) {
        const entries = snapshot(revision);
        return { kind: "snapshot", revision, entries, progress: progress(), sync: health };
      }
      if (after === revision && countedThrough === revision)
        return { kind: "unchanged", revision, progress: progress(), sync: health };
      const entries: PropertyEntries = Object.create(null);
      const removed: string[] = [];
      if (countedThrough < minRevision) snapshot(revision);
      if (after < revision || countedThrough < revision) {
        for (const { key, rev, row } of store.propertyChanges(boards(), Math.min(after, countedThrough))) {
          const projected = row && projectProperty(row);
          if (rev > countedThrough) count(key, projected?.status);
          if (rev <= after) continue;
          if (projected) entries[key] = projected.entry;
          else removed.push(key);
        }
        countedThrough = revision;
      }
      const meta = { revision, progress: progress(), sync: health };
      return after === revision ? { kind: "unchanged", ...meta } : { kind: "delta", ...meta, entries, removed };
    }),
  };
}
