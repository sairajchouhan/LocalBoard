import type { PropertyEntries, PropertyPoll, SyncHealth } from "@/shared/property-poll";
import { projectProperty } from "./issue-projection";
import type { IssueStore } from "./issue-store";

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
  let cachedIssues: { revision: number; body: string } | undefined;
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
  function snapshot(revision: number): PropertyEntries {
    statusByKey.clear();
    counts.pending = counts.error = counts.complete = 0;
    const rows = store.propertyRows(boards());
    const entries = Object.fromEntries(rows.map((row) => {
      const { entry, status } = projectProperty(row);
      count(row.key, status);
      return [row.key, entry];
    }));
    countedThrough = revision;
    return entries;
  }
  return {
    configure() {
      cachedIssues = undefined;
      store.setRevisionBoards(boards());
      read(() => snapshot(store.revision().revision));
    },
    revision: () => store.revision().revision,
    issues: () => read(() => {
      const { revision } = store.revision();
      if (cachedIssues?.revision === revision) {
        onBootCache?.(true);
        return cachedIssues;
      }
      // The boot cursor covers enrichment too, so the first poll can start at this exact revision.
      const issues = Object.values(snapshot(revision)).map(
        ({ errors: _errors, description: _description, commentText: _comments, ...issue }) => issue,
      );
      cachedIssues = { revision, body: JSON.stringify(issues) };
      onBootCache?.(false);
      return cachedIssues;
    }),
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
