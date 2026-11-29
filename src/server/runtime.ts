import type { BunRequest, Server } from "bun";
import { localOnly } from "@/shared/local-request";
import index from "@/client/index.html";
import * as mirror from "./mirror";
import { parsePreferences } from "@/shared/view-model";
import { serverConfiguration, tripsPath } from "./server-config";
import { fetchPreview } from "./link-preview";
import { remoteImage } from "./remote-image";
import { applyOps, uploadAttachment, uploadFailure } from "./jira-writes";
import { retryWriteResponse, writeJsonResponse } from "./write-response";
import { jira, canWrite } from "./jira";
import { createJiraBoardCatalog } from "./jira-boards";
import { searchMentionPeople } from "./jira-people";
import * as inbox from "./notifications";
import { jiraProblem } from "./jira-problem";
import { tripLog } from "./trip-log";

const json = (body: string) =>
  new Response(body, { headers: { "Content-Type": "application/json" } });

/** Starts the Jira mirror and inbox prefetch, then returns the full configured route table for `Bun.serve`. */
export async function startRuntime(getServer: () => Server<undefined>) {
  // Field discovery, then the poll loops; the API serves only once the mirror can project issues.
  await mirror.start();
  // The inbox's first page is read now, so the first browser to open it has rows at once (R4-inbox-D5).
  inbox.refreshKept();
  const availableBoards = createJiraBoardCatalog({
    read: jira,
    configuredBoards: () => mirror.BOARDS,
  });

  return {
    "/*": index,
    "/api/views": localOnly(async (req) => mirror.views.handle(req, (await mirror.clientInfo()).namespace)),
    "/api/views/:id": localOnly(async (req: BunRequest<"/api/views/:id">) =>
      mirror.views.handle(req, (await mirror.clientInfo()).namespace, req.params.id),
    ),
    "/api/boards": {
      GET: localOnly(() => Response.json(mirror.boards())),
      POST: localOnly(async (req) => {
        try {
          const { board } = await req.json().catch(() => ({}));
          return Response.json(await mirror.addBoard(typeof board === "string" ? board : ""));
        } catch (e) {
          return Response.json(
            { error: e instanceof Error ? e.message : "Could not add the board." },
            { status: 422 },
          );
        }
      }),
    },
    "/api/boards/available": {
      GET: localOnly(async (req) => {
        try {
          const url = new URL(req.url);
          const name = url.searchParams.get("name")?.trim() || undefined;
          const refresh = url.searchParams.get("refresh") === "1";
          return Response.json(await availableBoards({ name, refresh }));
        } catch (e) {
          return Response.json(
            { error: jiraProblem(e, serverConfiguration().site) },
            { status: 503 },
          );
        }
      }),
    },
    "/api/boards/:id": {
      DELETE: localOnly(async (req: BunRequest<"/api/boards/:id">) => {
        try {
          await mirror.removeBoard(Number(req.params.id));
          return new Response(null, { status: 204 });
        } catch (e) {
          return Response.json(
            { error: e instanceof Error ? e.message : "Could not remove the board." },
            { status: 422 },
          );
        }
      }),
    },
    // Server-sent events: one "changed" message whenever the mirror took in something new from Jira.
    "/api/events": localOnly((req) => {
      getServer().timeout(req, 0);
      const issue = new URL(req.url).searchParams.get("issue") || undefined,
        bytes = new TextEncoder();
      let stop = () => {};
      return new Response(
        new ReadableStream({
          start(stream) {
            stream.enqueue(bytes.encode(": open\n\n"));
            stop = mirror.watch({
              issue,
              send: (kind = "changed") => {
                try {
                  stream.enqueue(bytes.encode(`data: ${kind}\n\n`));
                } catch {
                  stop();
                }
              },
            });
            req.signal.addEventListener("abort", () => stop());
          },
          cancel: () => stop(),
        }),
        { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store" } },
      );
    }),
    "/api/client": localOnly(async () => {
      try {
        return Response.json({
          ...(await mirror.clientInfo()),
          writable: canWrite(serverConfiguration().site),
        });
      } catch (e) {
        return Response.json(
          { error: jiraProblem(e, serverConfiguration().site) },
          { status: 503 },
        );
      }
    }),
    "/api/sync": localOnly(() => Response.json(mirror.syncHealth())),
    "/api/inbox": {
      GET: localOnly(async (req) => {
        const params = new URL(req.url).searchParams,
          category = params.get("category");
        try {
          const after = params.get("after") || undefined,
            kind = category === "direct" || category === "watching" ? category : undefined;
          // `kept`: the server's last first page, for a browser with none of its own to show while Jira's is read (R4-inbox-D5).
          if (params.has("kept")) {
            const page = inbox.keptFirstPage(kind);
            return page
              ? Response.json({ ...page, writable: canWrite(serverConfiguration().site) })
              : new Response(null, { status: 204 });
          }
          // The badge counts every unread row, not just the loaded pages; without the list it falls back to them.
          const page = after ? await inbox.feed(kind, after) : await inbox.firstPage(kind);
          return Response.json({ ...page, writable: canWrite(serverConfiguration().site) });
        } catch (e) {
          console.error("[inbox]", String(e).slice(0, 300));
          return Response.json({ error: "Could not read Jira notifications." }, { status: 503 });
        }
      }),
      POST: localOnly(async (req) => {
        if (!canWrite(serverConfiguration().site))
          return Response.json(
            { error: "Jira writes are disabled for this site." },
            { status: 403 },
          );
        let body: { action?: unknown; groups?: unknown; except?: unknown };
        try {
          body = await req.json();
        } catch {
          return Response.json({ error: "Invalid request" }, { status: 400 });
        }
        const groups = Array.isArray(body.groups)
          ? body.groups.filter((g): g is string => typeof g === "string").slice(0, 50)
          : [];
        try {
          if ((body.action === "read" || body.action === "unread") && groups.length)
            await inbox.writing(() => inbox.mark(groups, body.action === "read"));
          else if (body.action === "read-all") {
            // The groups it changed let ⌥U's undo reach rows that were never loaded.
            const except = Array.isArray(body.except)
              ? body.except.filter((h): h is string => typeof h === "string")
              : [];
            return Response.json({ ok: true, groups: await inbox.writing(() => inbox.readAll(except)) });
          } else if (body.action === "seen") await inbox.clearUnseen(); // the bell count only: rows and read state stay
          else return Response.json({ error: "Invalid request" }, { status: 400 });
          return Response.json({ ok: true });
        } catch (e) {
          console.error("[inbox]", String(e).slice(0, 300));
          if (e instanceof inbox.NoAnswer) return retryWriteResponse();
          return Response.json({ error: "Jira did not update the notification." }, { status: 502 });
        }
      }),
    },
    // A row's earlier notifications (Jira's "+3 updates from …"), five at a time.
    "/api/inbox/group": localOnly(async (req) => {
      const params = new URL(req.url).searchParams,
        id = params.get("id") ?? "";
      if (!id.startsWith("ari:cloud:")) return Response.json({ error: "Invalid request" }, { status: 400 });
      try {
        return Response.json(await inbox.group(id, params.get("after") || undefined));
      } catch (e) {
        console.error("[inbox]", String(e).slice(0, 300));
        return Response.json({ error: "Could not read Jira notifications." }, { status: 503 });
      }
    }),
    "/api/properties": localOnly(() => Response.json(mirror.properties())),
    "/api/options": localOnly(async () => {
      try {
        return Response.json(await mirror.options());
      } catch {
        return Response.json({ error: "Could not read Jira's options." }, { status: 503 });
      }
    }),
    "/api/users": localOnly(async (req) => {
      const params = new URL(req.url).searchParams;
      try {
        return Response.json(
          await searchMentionPeople(jira, params.get("query") ?? "", params.get("issue") || undefined),
        );
      } catch {
        return Response.json({ error: "Could not search Jira people." }, { status: 503 });
      }
    }),
    "/api/view-defaults": localOnly(() => Response.json(mirror.viewDefaults())),
    "/api/view-defaults/:board": {
      PUT: localOnly(async (req: BunRequest<"/api/view-defaults/:board">) => {
        const id = Number(req.params.board);
        if (!mirror.BOARDS.includes(id)) return new Response("Unknown board", { status: 404 });
        try {
          const display = parsePreferences({ display: await req.json() }).display;
          mirror.saveViewDefault(id, display);
          return Response.json(display);
        } catch {
          return Response.json({ error: "Invalid display settings" }, { status: 400 });
        }
      }),
    },
    "/api/trips": { POST: localOnly(tripLog(tripsPath)) },
    "/api/remote-image": localOnly((req) => remoteImage(new URL(req.url).searchParams.get("url") ?? "")),
    "/api/issues": localOnly(() => json(mirror.issues())),
    "/api/avatar": { GET: localOnly(mirror.avatar) },
    "/api/favicon": { GET: localOnly(mirror.favicon) },
    "/api/smart-link": localOnly(async (req) =>
      Response.json(await mirror.smartLinkDetails(new URL(req.url).searchParams.get("url") ?? "")),
    ),
    "/api/link-preview": localOnly(async (req) =>
      Response.json(await fetchPreview(new URL(req.url).searchParams.get("url") ?? "")),
    ),
    "/api/issues/:key": localOnly(async (req: BunRequest<"/api/issues/:key">) => {
      try {
        const full = await mirror.issue(req.params.key);
        return full ? json(full) : Response.json({ error: "not found" }, { status: 404 });
      } catch {
        return Response.json(
          { error: "Could not read Jira issue details. Retry the request." },
          { status: 503 },
        );
      }
    }),
    "/api/issues/:key/pull-requests": localOnly(async (req: BunRequest<"/api/issues/:key/pull-requests">) => {
      try {
        return Response.json(await mirror.pullRequests(req.params.key));
      } catch {
        return Response.json({ error: "Could not read the pull requests from Jira." }, { status: 503 });
      }
    }),
    "/api/issues/:key/history": localOnly(async (req: BunRequest<"/api/issues/:key/history">) => {
      try {
        const history = await mirror.history(req.params.key);
        return history ? json(history) : Response.json({ error: "not found" }, { status: 404 });
      } catch {
        return Response.json(
          { error: "Could not read the Jira history. Retry the request." },
          { status: 503 },
        );
      }
    }),
    "/api/issues/:key/ops": {
      POST: localOnly(async (req: BunRequest<"/api/issues/:key/ops">) => {
        if (!canWrite(serverConfiguration().site))
          return Response.json(
            { error: "Jira writes are disabled for this site." },
            { status: 403 },
          );
        let body: { ops: unknown; board?: unknown; settle?: unknown; resend?: unknown };
        try {
          body = await req.json();
        } catch {
          return Response.json({ error: "Invalid request" }, { status: 400 });
        }
        if (!Array.isArray(body.ops))
          return Response.json({ error: "Invalid request" }, { status: 400 });
        const result = await applyOps(
          req.params.key,
          body.ops,
          typeof body.board === "number" ? body.board : undefined,
          body.settle !== false,
          body.resend === true,
        );
        return writeJsonResponse(result);
      }),
    },
    "/api/issues/:key/attachments": {
      POST: localOnly(async (req: BunRequest<"/api/issues/:key/attachments">) => {
        if (!canWrite(serverConfiguration().site))
          return Response.json(
            { error: "Jira writes are disabled for this site." },
            { status: 403 },
          );
        // A body that isn't a file never reached Jira: a refusal, not one to send again.
        const form = await req.formData().catch(() => undefined),
          file = form?.get("file"),
          client = form?.get("client");
        if (!(file instanceof File)) return Response.json({ error: "Choose a file." }, { status: 400 });
        try {
          const made = await uploadAttachment(
            req.params.key,
            file,
            typeof client === "string" && client ? client : undefined,
          );
          const [mediaId, issue] = await Promise.all([
            mirror.media.identify(made.id),
            made.attachment && made.issueId
              ? undefined
              : jira(`/rest/api/3/issue/${encodeURIComponent(req.params.key)}?fields=attachment`),
          ]);
          const attachment = made.attachment ??
            issue?.fields.attachment?.find((a: any) => String(a.id) === made.id) ?? {
              id: made.id,
              filename: file.name,
              mimeType: file.type,
              size: file.size,
            };
          return Response.json({
            attachment: {
              id: String(attachment.id),
              name: attachment.filename,
              type: attachment.mimeType,
              size: attachment.size,
              url: `/api/issues/${encodeURIComponent(req.params.key)}/attachments/${attachment.id}`,
              mediaId,
              // Matched after a lost answer, not answered by Jira: never deleted as an orphan.
              ...(made.found ? { found: true } : {}),
            },
            collection: `jira-${made.issueId ?? issue.id}`,
          });
        } catch (e) {
          return writeJsonResponse(uploadFailure(e));
        }
      }),
    },
    // The attachment an upload made, by the app's id for it, so a cut-off draft upload is removed by id, never guessed (R2-comments-D5).
    "/api/uploads/:client": localOnly((req: BunRequest<"/api/uploads/:client">) => {
      // No id yet: the upload was sent and its answer hasn't come (or was lost).
      const made = mirror.ledger.made(`upload:${req.params.client}`);
      return made
        ? Response.json(
            made.key ? { id: made.key, ...(made.found ? { found: true } : {}) } : { pending: true },
          )
        : Response.json({ error: "No such upload" }, { status: 404 });
    }),
    "/api/issues/:key/media/:mediaId": localOnly(
      async (req: BunRequest<"/api/issues/:key/media/:mediaId">) => {
        if (req.method !== "GET")
          return new Response("Method not allowed", { status: 405, headers: { Allow: "GET" } });
        try {
          const attachment = await mirror.media.resolve(req.params.key, req.params.mediaId);
          return attachment
            ? Response.json(attachment, { headers: { "Cache-Control": "private, no-store" } })
            : Response.json({ error: "Media not found" }, { status: 404 });
        } catch {
          return Response.json(
            { error: "Could not resolve media. Retry the request." },
            { status: 503 },
          );
        }
      },
    ),
    "/api/issues/:key/attachments/:id": localOnly(
      async (req: BunRequest<"/api/issues/:key/attachments/:id">) => {
        try {
          return await mirror.media.content(req, req.params.key, req.params.id);
        } catch {
          return Response.json(
            { error: "Could not load attachment. Retry the request." },
            { status: 503 },
          );
        }
      },
    ),
  };
}
