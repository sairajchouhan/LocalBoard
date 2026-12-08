/**
 * Section-aware Confluence ADF diff and outline extraction.
 * Pure, dependency-free so both server and tests share one exact implementation.
 *
 * Handles all five breakage classes verified against live Confluence pages:
 * 1. Tables (row-keyed cell diffs instead of mangled raw line diffs)
 * 2. Images / mediaSingle (synthetic image tokens keyed by media id + filename/alt)
 * 3. Macros & rich nodes (extension, expand, status lozenges, inlineCard, mention)
 * 4. Attachments (passed in from /attachments fallback when ADF blocks are unchanged)
 * 5. Metadata-only no-ops (unchanged ncsStepVersion / __confluenceMetadata) vs formatting-only edits
 */

export type WordSpan = { kind: "equal" | "add" | "del"; text: string };

export type TableCellDelta = {
  column: string;
  before: string;
  after: string;
  changed: boolean;
};

export type DiffHunk = {
  kind: "added" | "removed" | "modified";
  nodeKind: "paragraph" | "listItem" | "codeBlock" | "tableRow" | "media" | "macro" | "taskItem" | "blockquote" | "panel";
  section: string;
  before?: string;
  after?: string;
  words?: WordSpan[];
  codeLang?: string;
  rowKey?: string;
  cells?: TableCellDelta[];
};

export type SectionDiff = {
  section: string;
  added: number;
  removed: number;
  modified: number;
  hunks: DiffHunk[];
};

export type ConfluenceEditChangeKind = "content" | "formatting-only" | "noop-metadata" | "attachments-only";

export type ConfluenceEditDiff = {
  fromVersion: number;
  toVersion: number;
  latestVersion: number;
  editsCombined: number;
  windowMinutes: number;
  editedSince: number;
  changeKind: ConfluenceEditChangeKind;
  sections: SectionDiff[];
  totalHunks: number;
  attachmentsChanged: string[];
  summaryLine: string;
};

export type ConfluencePageOutline = {
  lead: string;
  headings: string[];
  tableCount: number;
  codeBlockCount: number;
  jiraKeys: string[];
  needsInput: string[];
  mentionsMe: boolean;
  pageStatus?: string;
};

export type AdfBlock = {
  section: string;
  nodeKind: DiffHunk["nodeKind"];
  key: string;
  text: string;
  codeLang?: string;
  rowKey?: string;
  rowCells?: { column: string; value: string }[];
};

type AdfNode = {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: { type?: string; attrs?: Record<string, unknown> }[];
  content?: AdfNode[];
};

const JIRA_KEY_RE = /\b[A-Z][A-Z0-9_]+-\d+\b/g;
const NEEDS_INPUT_RE = /\[NEEDS (?:INPUT|RESEARCH)\][^\n.;]*/gi;

function parseAdf(input: unknown): AdfNode | null {
  if (!input) return null;
  if (typeof input === "string") {
    try {
      return JSON.parse(input) as AdfNode;
    } catch {
      return null;
    }
  }
  return typeof input === "object" ? (input as AdfNode) : null;
}

const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Flattens inline ADF content into readable text, preserving status lozenges, mentions, smart links, and code. */
export function inlineAdfText(node: AdfNode | null | undefined, userNames?: Record<string, string>): string {
  if (!node) return "";
  switch (node.type) {
    case "text":
      return str(node.text);
    case "hardBreak":
      return "\n";
    case "mention": {
      const text = str(node.attrs?.text);
      if (text) return text;
      const id = str(node.attrs?.id);
      const resolved = id && userNames?.[id];
      return resolved ? `@${resolved}` : "@someone";
    }
    case "status": {
      const label = str(node.attrs?.text).trim();
      return label ? `[${label}]` : "";
    }
    case "emoji":
      return str(node.attrs?.text) || str(node.attrs?.shortName);
    case "inlineCard": {
      const url = str(node.attrs?.url);
      if (!url) return "";
      const pr = url.match(/\/pull\/(\d+)/);
      if (pr) return `#${pr[1]}`;
      const issue = url.match(/\/browse\/([A-Z][A-Z0-9_]+-\d+)/);
      if (issue) return issue[1]!;
      return url.replace(/^https?:\/\//, "").slice(0, 60);
    }
    case "date": {
      const ts = Number(node.attrs?.timestamp);
      return Number.isFinite(ts) ? new Date(ts).toISOString().slice(0, 10) : "";
    }
    case "media":
    case "mediaInline": {
      const name = str(node.attrs?.["__fileName"]) || str(node.attrs?.alt) || str(node.attrs?.id).slice(0, 8) || "file";
      return `[Image: ${name}]`;
    }
    case "inlineExtension":
    case "extension": {
      const ext = str(node.attrs?.extensionKey) || str(node.attrs?.extensionType) || "macro";
      return `[Macro: ${ext}]`;
    }
    default: {
      const parts = (node.content ?? []).map((child) => inlineAdfText(child, userNames)).filter(Boolean);
      if (node.type === "paragraph" || node.type === "heading") return parts.join("").replace(/[ \t]+/g, " ").trim();
      return parts.join(node.type === "doc" ? "\n" : " ").replace(/[ \t]+/g, " ").trim();
    }
  }
}

/** Extracts section-labeled semantic blocks from an ADF document. */
export function extractAdfBlocks(input: unknown, userNames?: Record<string, string>): AdfBlock[] {
  const doc = parseAdf(input);
  if (!doc) return [];
  const blocks: AdfBlock[] = [];
  const headingStack: { level: number; text: string }[] = [];
  const currentSection = () => (headingStack.length ? headingStack.map((h) => h.text).join(" › ") : "Top of page");

  const pushHeading = (level: number, text: string) => {
    const clean = text.trim();
    if (!clean) return;
    while (headingStack.length && headingStack[headingStack.length - 1]!.level >= level) headingStack.pop();
    headingStack.push({ level, text: clean });
  };

  const walk = (node: AdfNode, expandPrefix = "") => {
    const section = expandPrefix ? `${currentSection()} › ${expandPrefix}` : currentSection();
    switch (node.type) {
      case "heading": {
        const level = Number(node.attrs?.level) || 2;
        pushHeading(level, inlineAdfText(node, userNames));
        return;
      }
      case "expand":
      case "nestedExpand": {
        const title = str(node.attrs?.title).trim() || "Expanded section";
        for (const child of node.content ?? []) walk(child, `[${title}]`);
        return;
      }
      case "paragraph": {
        const text = inlineAdfText(node, userNames);
        if (text) blocks.push({ section, nodeKind: "paragraph", key: `p:${section}:${blocks.length}`, text });
        return;
      }
      case "codeBlock": {
        const lang = str(node.attrs?.language) || "text";
        const text = (node.content ?? []).map((c) => str(c.text)).join("").trim();
        if (text) blocks.push({ section, nodeKind: "codeBlock", key: `code:${section}:${lang}`, text, codeLang: lang });
        return;
      }
      case "bulletList":
      case "orderedList": {
        const ordered = node.type === "orderedList";
        let idx = Number(node.attrs?.order) || 1;
        for (const item of node.content ?? []) {
          const textParts: string[] = [];
          for (const child of item.content ?? []) {
            if (child.type === "bulletList" || child.type === "orderedList") {
              walk(child, expandPrefix);
            } else {
              const t = inlineAdfText(child, userNames);
              if (t) textParts.push(t);
            }
          }
          const combined = textParts.join(" ").trim();
          if (combined) {
            const prefix = ordered ? `${idx}. ` : "• ";
            blocks.push({ section, nodeKind: "listItem", key: `li:${section}:${blocks.length}`, text: prefix + combined });
          }
          idx++;
        }
        return;
      }
      case "taskList": {
        for (const item of node.content ?? []) {
          const done = str(item.attrs?.state).toUpperCase() === "DONE";
          const text = inlineAdfText(item, userNames);
          if (text) {
            blocks.push({
              section,
              nodeKind: "taskItem",
              key: `task:${section}:${str(item.attrs?.localId) || blocks.length}`,
              text: `${done ? "[x]" : "[ ]"} ${text}`,
            });
          }
        }
        return;
      }
      case "blockquote": {
        const text = (node.content ?? []).map((c) => inlineAdfText(c, userNames)).filter(Boolean).join(" ").trim();
        if (text) blocks.push({ section, nodeKind: "blockquote", key: `bq:${section}:${blocks.length}`, text });
        return;
      }
      case "panel": {
        const panelType = str(node.attrs?.panelType) || "info";
        const text = (node.content ?? []).map((c) => inlineAdfText(c, userNames)).filter(Boolean).join(" ").trim();
        if (text) blocks.push({ section, nodeKind: "panel", key: `panel:${section}:${panelType}`, text: `[${panelType}] ${text}` });
        return;
      }
      case "mediaSingle":
      case "mediaGroup": {
        for (const child of node.content ?? []) {
          if (child.type === "media") {
            const name = str(child.attrs?.["__fileName"]) || str(child.attrs?.alt) || "attachment";
            const id = str(child.attrs?.id) || name;
            blocks.push({
              section,
              nodeKind: "media",
              key: `media:${section}:${id}`,
              text: `[Image: ${name}]`,
            });
          }
        }
        return;
      }
      case "extension":
      case "bodiedExtension": {
        const ext = str(node.attrs?.extensionKey) || str(node.attrs?.extensionType) || "macro";
        const params = node.attrs?.parameters ? JSON.stringify(node.attrs.parameters).slice(0, 120) : "";
        const body = node.type === "bodiedExtension" ? inlineAdfText(node, userNames) : "";
        blocks.push({
          section,
          nodeKind: "macro",
          key: `macro:${section}:${ext}:${str(node.attrs?.localId) || blocks.length}`,
          text: body ? `[Macro: ${ext}] ${body}` : `[Macro: ${ext}]${params ? ` ${params}` : ""}`,
        });
        return;
      }
      case "table": {
        const rows = (node.content ?? []).filter((r) => r.type === "tableRow");
        if (!rows.length) return;
        const firstRowCells = rows[0]!.content ?? [];
        const hasHeader = firstRowCells.some((c) => c.type === "tableHeader");
        const headers = hasHeader
          ? firstRowCells.map((c, i) => inlineAdfText(c, userNames) || `Col ${i + 1}`)
          : firstRowCells.map((_, i) => (i === 0 ? "Field" : `Value${i > 1 ? ` ${i}` : ""}`));
        const dataRows = hasHeader ? rows.slice(1) : rows;
        for (let rIdx = 0; rIdx < dataRows.length; rIdx++) {
          const cells = (dataRows[rIdx]!.content ?? []).map((cell, cIdx) => ({
            column: headers[cIdx] ?? `Col ${cIdx + 1}`,
            value: inlineAdfText(cell, userNames),
          }));
          const rowKey = cells[0]?.value?.trim() || `Row ${rIdx + 1}`;
          const text = cells.map((c) => `${c.column}: ${c.value}`).join(" | ");
          if (text.replace(/[|:\s]/g, "")) {
            blocks.push({
              section,
              nodeKind: "tableRow",
              key: `tr:${section}:${rowKey.toLowerCase()}`,
              text,
              rowKey,
              rowCells: cells,
            });
          }
        }
        return;
      }
      default: {
        for (const child of node.content ?? []) walk(child, expandPrefix);
      }
    }
  };

  walk(doc);
  return blocks;
}

/** Strips Confluence internal metadata attributes (`__confluenceMetadata`, `localId`) for structural comparison. */
function stripConfluenceNoise(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(stripConfluenceNoise);
  if (!node || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    if (k === "__confluenceMetadata" || k === "localId") continue;
    out[k] = stripConfluenceNoise(v);
  }
  return out;
}

/** Word-level diff using bounded LCS so inline rewordings highlight crisply without ever blowing up on huge blocks. */
export function diffWords(before: string, after: string): WordSpan[] {
  const tok = (s: string) => s.match(/\S+|\s+/g) ?? [];
  const a = tok(before);
  const b = tok(after);
  if (a.length * b.length > 90_000) {
    return [
      ...(before ? [{ kind: "del" as const, text: before }] : []),
      ...(before && after ? [{ kind: "equal" as const, text: " " }] : []),
      ...(after ? [{ kind: "add" as const, text: after }] : []),
    ];
  }
  const m = a.length, n = b.length;
  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }
  const raw: WordSpan[] = [];
  let i = 0, j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      raw.push({ kind: "equal", text: a[i]! });
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      raw.push({ kind: "del", text: a[i]! });
      i++;
    } else {
      raw.push({ kind: "add", text: b[j]! });
      j++;
    }
  }
  while (i < m) raw.push({ kind: "del", text: a[i++]! });
  while (j < n) raw.push({ kind: "add", text: b[j++]! });

  const merged: WordSpan[] = [];
  for (const span of raw) {
    const prev = merged[merged.length - 1];
    if (prev && prev.kind === span.kind) prev.text += span.text;
    else merged.push({ ...span });
  }
  return merged;
}

function diceSimilarity(a: string, b: string): number {
  const words = (s: string) => new Set((s.toLowerCase().match(/[a-z0-9_-]{2,}/g) ?? []));
  const sa = words(a), sb = words(b);
  if (!sa.size && !sb.size) return 1;
  let inter = 0;
  for (const w of sa) if (sb.has(w)) inter++;
  return (2 * inter) / (sa.size + sb.size);
}

function diffTableRow(before: AdfBlock, after: AdfBlock): TableCellDelta[] {
  const aCells = before.rowCells ?? [];
  const bCells = after.rowCells ?? [];
  const len = Math.max(aCells.length, bCells.length);
  const out: TableCellDelta[] = [];
  for (let i = 0; i < len; i++) {
    const column = bCells[i]?.column ?? aCells[i]?.column ?? `Col ${i + 1}`;
    const bVal = aCells[i]?.value ?? "";
    const aVal = bCells[i]?.value ?? "";
    out.push({ column, before: bVal, after: aVal, changed: bVal !== aVal });
  }
  return out;
}

export type DiffConfluenceInput = {
  beforeAdf: unknown;
  afterAdf: unknown;
  fromVersion: number;
  toVersion: number;
  latestVersion: number;
  editsCombined?: number;
  windowMinutes?: number;
  beforeStepVersion?: string | null;
  afterStepVersion?: string | null;
  attachmentsChanged?: string[];
  userNames?: Record<string, string>;
};

/** Produces a section-grouped, word-highlighted diff between two Confluence ADF versions. */
export function diffConfluenceAdf(input: DiffConfluenceInput): ConfluenceEditDiff {
  const beforeBlocks = extractAdfBlocks(input.beforeAdf, input.userNames);
  const afterBlocks = extractAdfBlocks(input.afterAdf, input.userNames);
  const editsCombined = Math.max(1, input.editsCombined ?? 1);
  const windowMinutes = Math.max(0, Math.round(input.windowMinutes ?? 0));
  const editedSince = Math.max(0, input.latestVersion - input.toVersion);
  const attachmentsChanged = input.attachmentsChanged ?? [];

  // Group blocks by section to avoid cross-section false matches.
  const sectionOrder: string[] = [];
  const bySection = (blocks: AdfBlock[]) => {
    const map = new Map<string, AdfBlock[]>();
    for (const b of blocks) {
      if (!sectionOrder.includes(b.section)) sectionOrder.push(b.section);
      const list = map.get(b.section) ?? [];
      list.push(b);
      map.set(b.section, list);
    }
    return map;
  };
  const beforeMap = bySection(beforeBlocks);
  const afterMap = bySection(afterBlocks);

  const sections: SectionDiff[] = [];
  for (const section of sectionOrder) {
    const aList = [...(beforeMap.get(section) ?? [])];
    const bList = [...(afterMap.get(section) ?? [])];
    const aMatched = new Set<number>();
    const bMatched = new Set<number>();
    const hunks: DiffHunk[] = [];

    // Pass 1: exact text + nodeKind matches (no change)
    const bByExact = new Map<string, number[]>();
    bList.forEach((b, j) => {
      const k = `${b.nodeKind}\0${b.text}`;
      const list = bByExact.get(k) ?? [];
      list.push(j);
      bByExact.set(k, list);
    });
    aList.forEach((a, i) => {
      const k = `${a.nodeKind}\0${a.text}`;
      const bucket = bByExact.get(k);
      if (bucket?.length) {
        aMatched.add(i);
        bMatched.add(bucket.shift()!);
      }
    });

    // Pass 2: keyed tableRow & codeBlock & media matches (same rowKey / lang / id)
    for (let i = 0; i < aList.length; i++) {
      if (aMatched.has(i)) continue;
      const a = aList[i]!;
      if (a.nodeKind !== "tableRow" && a.nodeKind !== "codeBlock" && a.nodeKind !== "media") continue;
      const j = bList.findIndex(
        (b, idx) =>
          !bMatched.has(idx) &&
          b.nodeKind === a.nodeKind &&
          ((a.nodeKind === "tableRow" && a.rowKey && b.rowKey && a.rowKey.toLowerCase() === b.rowKey.toLowerCase()) ||
            (a.nodeKind === "codeBlock" && a.codeLang === b.codeLang) ||
            (a.nodeKind === "media" && a.key === b.key)),
      );
      if (j >= 0) {
        aMatched.add(i);
        bMatched.add(j);
        const b = bList[j]!;
        hunks.push({
          kind: "modified",
          nodeKind: a.nodeKind,
          section,
          before: a.text,
          after: b.text,
          words: diffWords(a.text, b.text),
          ...(b.codeLang ? { codeLang: b.codeLang } : {}),
          ...(b.rowKey ? { rowKey: b.rowKey } : {}),
          ...(a.nodeKind === "tableRow" ? { cells: diffTableRow(a, b) } : {}),
        });
      }
    }

    // Pass 3: similarity pairing for modified paragraphs / list items / tasks
    const unmatchedA = aList.map((b, i) => ({ b, i })).filter(({ i }) => !aMatched.has(i));
    const unmatchedB = bList.map((b, j) => ({ b, j })).filter(({ j }) => !bMatched.has(j));
    const pairs: { ai: number; bj: number; score: number }[] = [];
    for (const { b: a, i } of unmatchedA) {
      for (const { b, j } of unmatchedB) {
        if (a.nodeKind !== b.nodeKind) continue;
        const score = diceSimilarity(a.text, b.text);
        if (score >= 0.30) pairs.push({ ai: i, bj: j, score });
      }
    }
    pairs.sort((x, y) => y.score - x.score);
    for (const p of pairs) {
      if (aMatched.has(p.ai) || bMatched.has(p.bj)) continue;
      aMatched.add(p.ai);
      bMatched.add(p.bj);
      const a = aList[p.ai]!, b = bList[p.bj]!;
      hunks.push({
        kind: "modified",
        nodeKind: a.nodeKind,
        section,
        before: a.text,
        after: b.text,
        words: diffWords(a.text, b.text),
        ...(b.codeLang ? { codeLang: b.codeLang } : {}),
      });
    }

    // Pass 4: remaining removals & additions
    aList.forEach((a, i) => {
      if (aMatched.has(i)) return;
      hunks.push({
        kind: "removed",
        nodeKind: a.nodeKind,
        section,
        before: a.text,
        ...(a.codeLang ? { codeLang: a.codeLang } : {}),
        ...(a.rowKey ? { rowKey: a.rowKey } : {}),
      });
    });
    bList.forEach((b, j) => {
      if (bMatched.has(j)) return;
      hunks.push({
        kind: "added",
        nodeKind: b.nodeKind,
        section,
        after: b.text,
        ...(b.codeLang ? { codeLang: b.codeLang } : {}),
        ...(b.rowKey ? { rowKey: b.rowKey } : {}),
      });
    });

    if (hunks.length) {
      sections.push({
        section,
        added: hunks.filter((h) => h.kind === "added").length,
        removed: hunks.filter((h) => h.kind === "removed").length,
        modified: hunks.filter((h) => h.kind === "modified").length,
        hunks,
      });
    }
  }

  const totalHunks = sections.reduce((sum, s) => sum + s.hunks.length, 0);
  let changeKind: ConfluenceEditChangeKind = "content";
  if (totalHunks === 0) {
    if (attachmentsChanged.length > 0) {
      changeKind = "attachments-only";
    } else {
      const sameStep =
        !!input.beforeStepVersion &&
        !!input.afterStepVersion &&
        input.beforeStepVersion === input.afterStepVersion;
      const beforeStripped = JSON.stringify(stripConfluenceNoise(parseAdf(input.beforeAdf)));
      const afterStripped = JSON.stringify(stripConfluenceNoise(parseAdf(input.afterAdf)));
      changeKind = sameStep || beforeStripped === afterStripped ? "noop-metadata" : "formatting-only";
    }
  }

  const summaryLine = buildEditSummaryLine(changeKind, sections, totalHunks, attachmentsChanged);
  return {
    fromVersion: input.fromVersion,
    toVersion: input.toVersion,
    latestVersion: input.latestVersion,
    editsCombined,
    windowMinutes,
    editedSince,
    changeKind,
    sections,
    totalHunks,
    attachmentsChanged,
    summaryLine,
  };
}

function shortSectionLabel(section: string): string {
  const leaf = section.split(" › ").pop()?.trim() || section;
  const dash = leaf.indexOf(" — ");
  const clean = dash >= 2 && dash <= 24 ? leaf.slice(0, dash).trim() : leaf;
  return clean.length > 36 ? `${clean.slice(0, 35)}…` : clean;
}

function buildEditSummaryLine(
  changeKind: ConfluenceEditChangeKind,
  sections: SectionDiff[],
  totalHunks: number,
  attachmentsChanged: string[],
): string {
  if (changeKind === "noop-metadata") return "Metadata-only save (no visible change)";
  if (changeKind === "formatting-only") return "reformatted layout (no text changed)";
  if (changeKind === "attachments-only") {
    return attachmentsChanged.length === 1
      ? `updated attachment ${attachmentsChanged[0]}`
      : `updated ${attachmentsChanged.length} attachments`;
  }
  const named = sections.filter((s) => s.section !== "Top of page");
  const pool = named.length ? named : sections;
  const labels = pool.map((s) => shortSectionLabel(s.section));
  const mediaCount = sections.flatMap((s) => s.hunks).filter((h) => h.nodeKind === "media").length;
  if (mediaCount === totalHunks) {
    return `updated ${mediaCount} image${mediaCount === 1 ? "" : "s"} in ${labels[0]}`;
  }
  if (labels.length === 1) return `edited ${labels[0]}`;
  if (labels.length === 2) return `edited ${labels[0]} and ${labels[1]}`;
  return `edited ${labels[0]} and ${labels.length - 1} more`;
}

/** Extracts lead paragraph, H2/H3 outline, linked Jira keys, and action markers for created/shared pages. */
export function extractPageOutline(
  adf: unknown,
  currentUserAccountId?: string,
  userNames?: Record<string, string>,
): ConfluencePageOutline {
  const doc = parseAdf(adf);
  if (!doc) {
    return { lead: "", headings: [], tableCount: 0, codeBlockCount: 0, jiraKeys: [], needsInput: [], mentionsMe: false };
  }
  let lead = "";
  const headings: string[] = [];
  let tableCount = 0;
  let codeBlockCount = 0;
  let mentionsMe = false;
  let pageStatus: string | undefined;
  const jiraKeys = new Set<string>();
  const needsInput: string[] = [];

  const scan = (node: AdfNode) => {
    if (node.type === "heading") {
      const level = Number(node.attrs?.level) || 2;
      const text = inlineAdfText(node, userNames);
      if (text && level <= 3 && headings.length < 10) headings.push(text);
    } else if (node.type === "paragraph" && !lead) {
      const text = inlineAdfText(node, userNames);
      if (text.length >= 20) lead = text.slice(0, 260);
    } else if (node.type === "table") {
      tableCount++;
      // Check header metadata table for a Status row (e.g. Verified / Draft / In Review)
      if (!pageStatus) {
        for (const row of node.content ?? []) {
          const cells = (row.content ?? []).map((c) => inlineAdfText(c, userNames));
          if (cells.length >= 2 && /^status$/i.test(cells[0]!.trim()) && cells[1]!.trim()) {
            pageStatus = cells[1]!.trim().slice(0, 40);
            break;
          }
        }
      }
    } else if (node.type === "codeBlock") {
      codeBlockCount++;
    } else if (node.type === "mention") {
      if (currentUserAccountId && str(node.attrs?.id) === currentUserAccountId) mentionsMe = true;
    } else if (node.type === "text" && node.text) {
      for (const m of node.text.matchAll(JIRA_KEY_RE)) jiraKeys.add(m[0]);
      for (const m of node.text.matchAll(NEEDS_INPUT_RE)) {
        if (needsInput.length < 4) needsInput.push(m[0].trim().slice(0, 120));
      }
    }
    for (const child of node.content ?? []) scan(child);
  };
  scan(doc);

  return {
    lead,
    headings,
    tableCount,
    codeBlockCount,
    jiraKeys: [...jiraKeys].slice(0, 8),
    needsInput,
    mentionsMe,
    ...(pageStatus ? { pageStatus } : {}),
  };
}

/** Extracts Confluence page ID from standard `/wiki/spaces/.../pages/{id}` or `/wiki/pages/{id}` URLs. */
export function confluencePageIdOf(url: string): string {
  return url.match(/\/pages\/(\d+)(?:\/|$|[?#])/)?.[1] ?? url.match(/[?&]pageId=(\d+)/)?.[1] ?? "";
}

/** Checks whether a Confluence ADF comment mentions a specific accountId and lists other mentioned names. */
export function scanCommentMentions(
  adf: unknown,
  currentUserAccountId?: string,
  userNames?: Record<string, string>,
): { mentionsMe: boolean; mentionsOthers: string[]; mentionsBot: boolean } {
  const doc = parseAdf(adf);
  let mentionsMe = false;
  let mentionsBot = false;
  const others = new Set<string>();
  const walk = (n: AdfNode | null | undefined) => {
    if (!n) return;
    if (n.type === "mention") {
      const id = str(n.attrs?.id);
      const rawText = str(n.attrs?.text).replace(/^@/, "").trim();
      const name = (id && userNames?.[id]) || rawText;
      if (currentUserAccountId && id === currentUserAccountId) {
        mentionsMe = true;
      } else if (/^aisdlc$/i.test(name)) {
        mentionsBot = true;
      } else if (name) {
        others.add(name);
      }
    }
    for (const c of n.content ?? []) walk(c);
  };
  walk(doc);
  return { mentionsMe, mentionsOthers: [...others], mentionsBot };
}
