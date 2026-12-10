/**
 * When the mirror reads the site's `/rest/api/3/field` list. One success is enough for most sites, but Jira creates the
 * Sprint field only with the site's first Scrum project: while a sprint-capable board's site lacks that field, the list is
 * read again at most once a minute until it appears, and adding a board reads it again before the board syncs.
 */
export const FIELD_RETRY_MS = 60_000;

export function siteFieldReader({ read, cached, save, now = Date.now }: {
  read: () => Promise<unknown[]>;
  cached: () => unknown[] | null;
  save: (fields: unknown[]) => void;
  now?: () => number;
}) {
  /** When a failed read is retried; Infinity once a read succeeded. */
  let next = 0;
  /** When the last read was made, successful or not. */
  let last = -Infinity;
  return {
    /** Never read, a failed read's retry, or a sprint board still waiting for its site's Sprint field. */
    due(missingSprintField: boolean) {
      const t = now();
      return t >= next || (missingSprintField && t - last >= FIELD_RETRY_MS);
    },
    async read() {
      last = now();
      const fields = await read().catch(() => null);
      if (fields) {
        save(fields);
        next = Infinity;
        return fields;
      }
      next = last + FIELD_RETRY_MS;
      return cached();
    },
  };
}
