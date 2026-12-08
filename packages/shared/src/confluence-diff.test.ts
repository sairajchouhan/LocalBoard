import { describe, expect, test } from "bun:test";
import {
  confluencePageIdOf,
  diffConfluenceAdf,
  diffWords,
  extractPageOutline,
  scanCommentMentions,
} from "./confluence-diff";

const doc = (...content: any[]) => ({ type: "doc", version: 1, content });
const h = (level: number, text: string) => ({ type: "heading", attrs: { level }, content: [{ type: "text", text }] });
const p = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
const code = (language: string, text: string) => ({ type: "codeBlock", attrs: { language }, content: [{ type: "text", text }] });

describe("confluence-diff", () => {
  test("groups added, removed, and reworded paragraphs under their section headings with word diffs", () => {
    const before = doc(
      h(2, "Requirements"),
      p("R1. Session reads its length from plan key."),
      h(2, "Implementation Approach"),
      p('Legacy compare pins post-robot domain to the iframe origin. Today it uses domain "*".'),
    );
    const after = doc(
      h(2, "Requirements"),
      p("R1. Session reads its length from plan key."),
      p("R8. Every preview iframe loads only an http or https src."),
      h(2, "Implementation Approach"),
      p('Legacy compare keeps domain "*" on both post-robot clients and checks which window answered instead.'),
    );

    const diff = diffConfluenceAdf({
      beforeAdf: before,
      afterAdf: after,
      fromVersion: 18,
      toVersion: 20,
      latestVersion: 20,
      editsCombined: 2,
      windowMinutes: 5,
    });

    expect(diff.changeKind).toBe("content");
    expect(diff.editsCombined).toBe(2);
    expect(diff.editedSince).toBe(0);
    expect(diff.sections.map((s) => s.section)).toEqual(["Requirements", "Implementation Approach"]);
    expect(diff.sections[0]!.hunks[0]!.kind).toBe("added");
    expect(diff.sections[0]!.hunks[0]!.after).toContain("R8.");
    expect(diff.sections[1]!.hunks[0]!.kind).toBe("modified");
    expect(diff.sections[1]!.hunks[0]!.words?.some((w) => w.kind === "del")).toBe(true);
    expect(diff.sections[1]!.hunks[0]!.words?.some((w) => w.kind === "add")).toBe(true);
  });

  test("diffs tables cell-by-cell by row key and code blocks by word/flag delta", () => {
    const table = (status: string, pr: string) => ({
      type: "table",
      content: [
        {
          type: "tableRow",
          content: [
            { type: "tableHeader", content: [p("Repo")] },
            { type: "tableHeader", content: [p("Status")] },
          ],
        },
        {
          type: "tableRow",
          content: [
            { type: "tableCell", content: [p("live-preview-sdk")] },
            {
              type: "tableCell",
              content: [
                {
                  type: "paragraph",
                  content: [
                    { type: "status", attrs: { text: status } },
                    ...(pr ? [{ type: "text", text: " " }, { type: "inlineCard", attrs: { url: `https://github.com/org/repo/pull/${pr}` } }] : []),
                  ],
                },
              ],
            },
          ],
        },
      ],
    });

    const before = doc(h(2, "Step 2"), code("shell", "npm config set strict-allow-scripts=true --location=user"), table("NOT YET", ""));
    const after = doc(h(2, "Step 2"), code("shell", "npm config set strict-allow-scripts=true --location=project"), table("IN REVIEW", "693"));

    const diff = diffConfluenceAdf({ beforeAdf: before, afterAdf: after, fromVersion: 1, toVersion: 3, latestVersion: 3 });
    expect(diff.totalHunks).toBe(2);
    const codeHunk = diff.sections[0]!.hunks.find((x) => x.nodeKind === "codeBlock")!;
    expect(codeHunk.words?.some((w) => w.kind === "del" && w.text.includes("--location=user"))).toBe(true);
    expect(codeHunk.words?.some((w) => w.kind === "add" && w.text.includes("--location=project"))).toBe(true);

    const rowHunk = diff.sections[0]!.hunks.find((x) => x.nodeKind === "tableRow")!;
    expect(rowHunk.rowKey).toBe("live-preview-sdk");
    const statusCell = rowHunk.cells?.find((c) => c.column === "Status");
    expect(statusCell?.changed).toBe(true);
    expect(statusCell?.before).toBe("[NOT YET]");
    expect(statusCell?.after).toBe("[IN REVIEW] #693");
  });

  test("detects image-only removals even when paragraph counts are identical", () => {
    const media = (id: string, name: string) => ({
      type: "mediaSingle",
      content: [{ type: "media", attrs: { id, __fileName: name, type: "file" } }],
    });
    const before = doc(h(2, "Architecture"), p("Same text."), media("m1", "diagram-v1.png"), media("m2", "diagram-v2.png"));
    const after = doc(h(2, "Architecture"), p("Same text."), media("m2", "diagram-v2.png"));

    const diff = diffConfluenceAdf({ beforeAdf: before, afterAdf: after, fromVersion: 6, toVersion: 7, latestVersion: 7 });
    expect(diff.changeKind).toBe("content");
    expect(diff.totalHunks).toBe(1);
    expect(diff.sections[0]!.hunks[0]!.nodeKind).toBe("media");
    expect(diff.sections[0]!.hunks[0]!.kind).toBe("removed");
    expect(diff.sections[0]!.hunks[0]!.before).toBe("[Image: diagram-v1.png]");
  });

  test("classifies unchanged ncsStepVersion / metadata-only saves as noop-metadata", () => {
    const before = doc({
      type: "paragraph",
      content: [{ type: "text", text: "Link", marks: [{ type: "link", attrs: { href: "https://example.com", __confluenceMetadata: { versionAtSave: "16" } } }] }],
    });
    const after = doc({
      type: "paragraph",
      content: [{ type: "text", text: "Link", marks: [{ type: "link", attrs: { href: "https://example.com", __confluenceMetadata: { versionAtSave: "17" } } }] }],
    });

    const diff = diffConfluenceAdf({
      beforeAdf: before,
      afterAdf: after,
      fromVersion: 21,
      toVersion: 22,
      latestVersion: 23,
      beforeStepVersion: "3926",
      afterStepVersion: "3926",
    });
    expect(diff.changeKind).toBe("noop-metadata");
    expect(diff.totalHunks).toBe(0);
    expect(diff.editedSince).toBe(1);
  });

  test("extracts page outline, status, linked Jira keys, mentions, and page IDs", () => {
    const page = doc(
      {
        type: "table",
        content: [
          { type: "tableRow", content: [{ type: "tableCell", content: [p("Status")] }, { type: "tableCell", content: [p("Verified")] }] },
        ],
      },
      p("Two npm config changes protect developer laptops for VB-2806."),
      h(2, "Step 1: Minimum release age"),
      h(2, "Step 2: Block install scripts"),
      p("[NEEDS INPUT] confirm package owners"),
    );
    const outline = extractPageOutline(page);
    expect(outline.pageStatus).toBe("Verified");
    expect(outline.headings).toEqual(["Step 1: Minimum release age", "Step 2: Block install scripts"]);
    expect(outline.jiraKeys).toEqual(["VB-2806"]);
    expect(outline.needsInput.length).toBe(1);
    expect(confluencePageIdOf("https://site.atlassian.net/wiki/spaces/CE/pages/4742545554/TRD")).toBe("4742545554");

    const commentAdf = doc({
      type: "paragraph",
      content: [
        { type: "text", text: "cc " },
        { type: "mention", attrs: { id: "me-123", text: "@Alex" } },
        { type: "text", text: " and " },
        { type: "mention", attrs: { id: "other-456", text: "@Sam" } },
      ],
    });
    expect(scanCommentMentions(commentAdf, "me-123")).toEqual({
      mentionsMe: true,
      mentionsOthers: ["Sam"],
      mentionsBot: false,
    });
    expect(diffWords("old text", "new text").map((s) => s.kind)).toEqual(["del", "add", "equal"]);
  });
});
