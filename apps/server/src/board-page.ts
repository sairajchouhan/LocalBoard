import type { Database } from "bun:sqlite";
import type { Issue } from "@localboard/shared/issue-model";
import { projectProperty } from "./issue-projection";
import type { PropertyRow } from "./issue-store";

export type BoardPageRequest = {
  board: number;
  statuses: string[];
  offset: number;
  limit: number;
  descending: boolean;
  revision?: number;
};
export type BoardPageResult = { revision: number; total: number; issues: Issue[] };

export function isBoardPageRequest(value: unknown): value is BoardPageRequest {
  if (!value || typeof value !== "object") return false;
  const q = value as BoardPageRequest;
  return Number.isSafeInteger(q.board) && q.board > 0 && Array.isArray(q.statuses)
    && q.statuses.every((s) => typeof s === "string")
    && Number.isSafeInteger(q.offset) && q.offset >= 0
    && Number.isSafeInteger(q.limit) && q.limit > 0 && q.limit <= 512
    && typeof q.descending === "boolean"
    && (q.revision === undefined || (Number.isSafeInteger(q.revision) && q.revision > 0));
}

// Jira keys use ASCII project names and a positive issue number. Unsupported keys fall back to the full list.
function naturalKey(key: string): string | null {
  if (!/^[A-Z][A-Z0-9_]*-[1-9][0-9]*$/.test(key)) return null;
  let out = "";
  for (const token of key.match(/[0-9]+|./g)!) {
    if (/^[0-9]/.test(token)) {
      if (token.length > 200 || (token.length > 1 && token[0] === "0")) return null;
      out += `c${String(token.length).padStart(3, "0")}${token}`;
    } else out += token === "_" ? "a" : token === "-" ? "b" : `d${token}`;
  }
  return out;
}

export function boardPageSql(statusCount: number, descending: boolean): string {
  const direction = descending ? "DESC" : "ASC";
  const source = statusCount
    ? Array.from({ length: statusCount }, () =>
      "SELECT key, rank_order, key_order FROM issue_board_pages WHERE board = ? AND status = ?").join(" UNION ALL ")
    : "SELECT key, rank_order, key_order FROM issue_board_pages WHERE board = ?";
  return `${source} ORDER BY rank_order ${direction}, key_order ASC LIMIT ? OFFSET ?`;
}

const registered = new WeakSet<Database>();

export function boardPages(db: Database) {
  let read: ReturnType<typeof preparePages> | undefined;
  return (boards: readonly number[], input: BoardPageRequest): BoardPageResult | null => {
    if (!isBoardPageRequest(input) || !boards.includes(input.board)) return null;
    read ??= preparePages(db);
    return read(boards, input);
  };
}

// Keep the projection local to the connection that registered its SQLite functions.
function preparePages(db: Database) {
  if (!registered.has(db)) {
    db.function("board_natural_key", { deterministic: true }, naturalKey);
    db.function("board_rank_key", { deterministic: true }, (rank: string) => {
      let out = "";
      for (let i = 0; i < rank.length; i++) out += rank.charCodeAt(i).toString(16).padStart(4, "0");
      return out;
    });
    registered.add(db);
  }
  const status = `CASE WHEN p.source_updated = json_extract(i.slim, '$.updated')
    THEN COALESCE(json_extract(p.data, '$.status'), json_extract(i.slim, '$.status'), '')
    ELSE COALESCE(json_extract(i.slim, '$.status'), '') END`;
  const select = `SELECT i.key, m.board, ${status},
    board_rank_key(COALESCE(json_extract(i.slim, '$.rank'), '')), board_natural_key(i.key)
    FROM issues i JOIN issue_boards m ON m.key = i.key LEFT JOIN issue_properties p ON p.key = i.key`;
  const upsert = (where: string) => `INSERT INTO issue_board_pages (key, board, status, rank_order, key_order)
    ${select} WHERE ${where}
    ON CONFLICT(key, board) DO UPDATE SET status = excluded.status, rank_order = excluded.rank_order
    WHERE issue_board_pages.status IS NOT excluded.status OR issue_board_pages.rank_order IS NOT excluded.rank_order;`;
  db.transaction(() => {
    const exists = db.query("SELECT 1 FROM sqlite_temp_master WHERE type = 'table' AND name = 'issue_board_pages'").get();
    db.run(`CREATE TEMP TABLE IF NOT EXISTS issue_board_pages (
      key TEXT NOT NULL, board INTEGER NOT NULL, status TEXT NOT NULL, rank_order TEXT NOT NULL,
      key_order TEXT, PRIMARY KEY (key, board)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS board_pages_asc ON issue_board_pages (board, rank_order ASC, key_order ASC);
    CREATE INDEX IF NOT EXISTS board_pages_desc ON issue_board_pages (board, rank_order DESC, key_order ASC);
    CREATE INDEX IF NOT EXISTS board_pages_status_asc ON issue_board_pages (board, status, rank_order ASC, key_order ASC);
    CREATE INDEX IF NOT EXISTS board_pages_status_desc ON issue_board_pages (board, status, rank_order DESC, key_order ASC);
    CREATE INDEX IF NOT EXISTS board_pages_unsupported ON issue_board_pages (board) WHERE key_order IS NULL;`);
    if (!exists) db.run(`INSERT INTO issue_board_pages ${select}`);
    for (const [name, event, where, condition] of [
      ["issue_insert", "INSERT ON issues", "i.key = NEW.key", ""],
      ["issue_update", "UPDATE OF slim ON issues", "i.key = NEW.key", "WHEN OLD.slim IS NOT NEW.slim"],
      ["member_insert", "INSERT ON issue_boards", "i.key = NEW.key AND m.board = NEW.board", ""],
      ["property_insert", "INSERT ON issue_properties", "i.key = NEW.key", ""],
      ["property_update", "UPDATE OF data, source_updated ON issue_properties", "i.key = NEW.key", "WHEN OLD.data IS NOT NEW.data OR OLD.source_updated IS NOT NEW.source_updated"],
      ["property_delete", "DELETE ON issue_properties", "i.key = OLD.key", ""],
    ]) db.run(`CREATE TEMP TRIGGER IF NOT EXISTS page_${name} AFTER ${event} ${condition} BEGIN ${upsert(where!)} END`);
    db.run(`CREATE TEMP TRIGGER IF NOT EXISTS page_issue_delete AFTER DELETE ON issues BEGIN
      DELETE FROM issue_board_pages WHERE key = OLD.key; END;
    CREATE TEMP TRIGGER IF NOT EXISTS page_member_delete AFTER DELETE ON issue_boards BEGIN
      DELETE FROM issue_board_pages WHERE key = OLD.key AND board = OLD.board; END;`);
  })();

  return (boards: readonly number[], input: BoardPageRequest): BoardPageResult | null => {
    return db.transaction(() => {
      const { revision } = db.query<{ revision: number }, []>("SELECT revision FROM mirror_revision WHERE id = 1").get()!;
      if (input.revision !== undefined && input.revision !== revision) return null;
      if (db.query("SELECT 1 FROM issue_board_pages WHERE board = ? AND key_order IS NULL LIMIT 1").get(input.board)) return null;
      const statuses = [...new Set(input.statuses)];
      const countWhere = statuses.length ? ` AND status IN (${statuses.map(() => "?").join(",")})` : "";
      const total = db.query<{ total: number }, (string | number)[]>(
        `SELECT count(*) AS total FROM issue_board_pages WHERE board = ?${countWhere}`,
      ).get(input.board, ...statuses)!.total;
      const params = statuses.length ? statuses.flatMap((s) => [input.board, s]) : [input.board];
      const page = db.query<{ key: string }, (string | number)[]>(boardPageSql(statuses.length, input.descending))
        .all(...params, input.limit, input.offset);
      const read = db.query<PropertyRow, [string]>(`SELECT i.key, i.slim, p.data, p.source_updated
        FROM issues i LEFT JOIN issue_properties p ON p.key = i.key WHERE i.key = ?`);
      const memberships = db.query<{ board: number }, [string]>("SELECT board FROM issue_boards WHERE key = ?");
      const issues = page.map(({ key }) => {
        const row = read.get(key)!;
        const held = new Set(memberships.all(key).map((m) => m.board));
        const { entry } = projectProperty(row);
        const { errors: _errors, description: _description, commentText: _comments, ...issue } = entry;
        return { ...issue, boards: boards.filter((b) => held.has(b)) };
      });
      return { revision, total, issues };
    })();
  };
}
