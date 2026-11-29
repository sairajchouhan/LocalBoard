import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { createMediaCaches } from "./media-caches";

describe("createMediaCaches (real SQLite)", () => {
  test("prunes cached avatar/favicon images beyond maxImages and persists attachment media IDs", async () => {
    const db = new Database(":memory:", { strict: true });
    let now = 100;
    const mediaUuid = "11111111-2222-3333-4444-555555555555";
    const caches = createMediaCaches({
      db,
      site: "https://team.atlassian.net",
      auth: { site: "https://team.atlassian.net", email: "a@b.com", token: "tok" },
      readIssue: async () => ({
        key: "TEST-1",
        fields: {
          description: {
            type: "doc",
            version: 1,
            content: [{ type: "media", attrs: { id: mediaUuid, type: "file" } }],
          },
          attachment: [{ id: "10", filename: "shot.png", mimeType: "image/png", size: 4 }],
        },
      }),
      jira: async () => Response.json({}).json(),
      maxImages: 2,
      now: () => now,
    });

    caches.imageCache.set("https://team.atlassian.net/a.png", "image/png", new Uint8Array([1]));
    now = 200;
    caches.imageCache.set("https://team.atlassian.net/b.png", "image/png", new Uint8Array([2]));
    now = 300;
    caches.imageCache.set("https://team.atlassian.net/c.png", "image/png", new Uint8Array([3]));

    expect(caches.imageCache.get("https://team.atlassian.net/a.png")).toBeUndefined();
    expect(caches.imageCache.get("https://team.atlassian.net/b.png")?.body).toEqual(new Uint8Array([2]));
    expect(caches.imageCache.get("https://team.atlassian.net/c.png")?.body).toEqual(new Uint8Array([3]));

    // Persisted attachment_media rows resolve through attachmentGateway without hitting Jira.
    db.query("INSERT INTO attachment_media VALUES (?, ?)").run("10", mediaUuid);
    expect(await caches.media.identify("10")).toBe(mediaUuid);
    expect(await caches.media.resolve("TEST-1", mediaUuid)).toMatchObject({
      id: "10",
      name: "shot.png",
      mediaId: mediaUuid,
    });

    db.close();
  });
});
