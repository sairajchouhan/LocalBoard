import { smartLinkText, type SmartLinkDetails } from "./smart-link";
export type AdfMark = { type: string; attrs?: Record<string, unknown>; [key: string]: unknown };
export type AdfNode = {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: AdfMark[];
  content?: AdfNode[];
  version?: number;
  [key: string]: unknown;
};
export type AdfDocument = AdfNode & { type: "doc"; version: 1 };

export function safeLink(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (value.startsWith("#")) return value;
  try {
    const url = new URL(value);
    return ["https:", "http:", "mailto:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}
/** A Jira date node's day. Jira stores midnight UTC, so it is read in UTC to keep the day. */
export function jiraDate(timestamp: unknown): string {
  const date = new Date(Number(timestamp));
  return Number.isNaN(date.getTime())
    ? "Date"
    : date.toLocaleDateString(undefined, { timeZone: "UTC" });
}
export function plainDocument(text: string): AdfDocument {
  return {
    type: "doc",
    version: 1,
    content: text
      ? text.split(/\n{2,}/).map((p) => ({
          type: "paragraph",
          content: p
            .split("\n")
            .flatMap((line, i) => [
              ...(i ? [{ type: "hardBreak" }] : []),
              ...(line ? [{ type: "text", text: line }] : []),
            ]),
        }))
      : [],
  };
}
export function normalizeDocument(value: unknown): AdfDocument {
  if (typeof value === "string") return plainDocument(value);
  if (
    value &&
    typeof value === "object" &&
    (value as AdfNode).type === "doc" &&
    Array.isArray((value as AdfNode).content)
  )
    return structuredClone(value) as AdfDocument;
  return plainDocument("");
}

/** One JSON text per document, whatever order its keys were written in, so Jira's copy and the editor's compare equal. */
const canonical = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, canonical((value as Record<string, unknown>)[key])]),
        )
      : value;
/** Whether two descriptions are the same document: an edit that leaves it as it was is no change, and is never sent. */
export const sameDocument = (a: unknown, b: unknown) =>
  JSON.stringify(canonical(normalizeDocument(a))) === JSON.stringify(canonical(normalizeDocument(b)));

export function documentHasMedia(node: unknown, depth = 0): boolean {
  if (!node || typeof node !== "object" || depth > 100) return false;
  const value = node as AdfNode;
  if (
    (value.type === "media" || value.type === "mediaInline") &&
    (typeof value.attrs?.id === "string" || typeof value.attrs?.url === "string")
  )
    return true;
  return (
    Array.isArray(value.content) &&
    value.content.some((child) => documentHasMedia(child, depth + 1))
  );
}

const discarded = new Map<string, number>();
/** The owner threw this content away (a discarded draft): media still uploading from editors mounted before now is dropped, not added to the next draft. */
export const discardLateMedia = (scope: string) => {
  discarded.set(scope, performance.now());
};
export const lateMediaDiscarded = (scope: string | undefined, since: number) =>
  !!scope && (discarded.get(scope) ?? -Infinity) >= since;

/** Plain text → ADF: blank lines split paragraphs, single newlines become hard breaks. */
export function textToAdf(text: string): AdfDocument {
  return {
    type: "doc",
    version: 1,
    content: text
      .trim()
      .split(/\n{2,}/)
      .map((p) => ({
        type: "paragraph",
        content: p
          .split("\n")
          .flatMap((line, i) => [
            ...(i ? [{ type: "hardBreak" }] : []),
            ...(line ? [{ type: "text", text: line }] : []),
          ]),
      })),
  };
}

const CARDS = ["inlineCard", "blockCard", "embedCard"];
/** ADF as plain text, with each smart link read by `card`. */
function plainText(node: any, card: (node: any) => string): string {
  if (!node) return "";
  if (typeof node === "string") return node;
  if (node.type === "text") return node.text;
  if (node.type === "hardBreak") return "\n";
  if (node.attrs?.text) return node.attrs.text;
  if (CARDS.includes(node.type)) return card(node);
  const kids: string[] = (node.content ?? []).map((child: any) => plainText(child, card));
  if (node.type === "doc") return kids.join("\n\n");
  if (node.type === "bulletList" || node.type === "orderedList")
    return kids.map((k) => `- ${k}`).join("\n");
  return kids.join(node.type === "listItem" ? "\n" : "");
}

/** Plain text of ADF: what a reader sees, without formatting or media. */
export function adfToText(node: any, details?: (url: string) => SmartLinkDetails | undefined): string {
  return plainText(node, (card) =>
    smartLinkText(card.attrs?.url, card.attrs?.data, details?.(card.attrs?.url)),
  );
}

/** Canonical structural shape of an ADF node, stripping only non-semantic Jira noise (version, localId, __* keys)
 *  while preserving every node type, mark, link href, media id/collection, table colspan/rowspan, and unknown attrs.
 *  Jira also rewrites what it stores of our own text: it drops an empty text node and adds a mention's own attributes
 *  (its display text, an access level). None of that is content, so a conflict check that keeps it refuses the tab's
 *  next edit as someone else's change (qa-issue-3). */
function structuralShape(value: unknown, stripMediaIds = false): unknown {
  if (Array.isArray(value)) {
    const items = value
      .map((child) => structuralShape(child, stripMediaIds))
      .filter((child) => child !== undefined);
    return items.length ? items : undefined;
  }
  if (!value || typeof value !== "object") return value ?? undefined;
  const obj = value as Record<string, unknown>;
  if (obj.type === "text" && !obj.text) return undefined;
  if (obj.type === "mention")
    return { type: "mention", attrs: { id: (obj.attrs as Record<string, unknown> | undefined)?.id } };
  const isMedia = obj.type === "media" || obj.type === "mediaInline";
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort()) {
    if (key === "localId" || key === "version" || key.startsWith("__")) continue;
    if (stripMediaIds && isMedia && key === "attrs" && obj.attrs && typeof obj.attrs === "object") {
      const { id: _id, collection: _col, ...restAttrs } = obj.attrs as Record<string, unknown>;
      const shaped = structuralShape(restAttrs, stripMediaIds);
      if (shaped !== undefined) out[key] = shaped;
      continue;
    }
    const shaped = structuralShape(obj[key], stripMediaIds);
    if (shaped !== undefined && !(typeof shaped === "object" && !Array.isArray(shaped) && !Object.keys(shaped as object).length)) {
      out[key] = shaped;
    }
  }
  return out;
}

/** Wire-stable structural digest of a description for detecting formatting-only and media-only remote conflicts. */
export const documentDigest = (node: unknown): string =>
  JSON.stringify(structuralShape(normalizeDocument(node), false));

/** Whether two descriptions differ ONLY by temporary local→Jira media id/collection swaps (same structure & media count). */
export function mediaIdSwapOnly(a: unknown, b: unknown): boolean {
  const docA = normalizeDocument(a);
  const docB = normalizeDocument(b);
  if (sameDocument(docA, docB)) return false;
  return JSON.stringify(structuralShape(docA, true)) === JSON.stringify(structuralShape(docB, true));
}

export const descriptionBaseText = (node: unknown): string =>
  plainText(node, (card) => String(card.attrs?.url ?? ""));

export const descriptionBases = (node: unknown): string[] => [
  descriptionBaseText(node),
  adfToText(node),
  plainText(node, (card) => (card.type === "inlineCard" ? String(card.attrs?.url ?? "") : "")),
];
