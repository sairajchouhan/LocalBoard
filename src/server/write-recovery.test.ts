import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { WriteSubmission } from "./write-journal";

test("real process death preserves accepted writes and reconciles Jira's lost create/comment/upload answers", async () => {
  const dir = mkdtempSync(join(tmpdir(), "localboard-write-crash-"));
  const children: ReturnType<typeof Bun.spawn>[] = [];
  const issues: { key: string; properties: unknown[] }[] = [];
  const comments: { id: string; properties: unknown[] }[] = [];
  const attachments: { id: string; filename: string; size: number; author: { accountId: string }; created: string }[] = [];
  let hold = false;
  let summary = "Original", fieldWrites = 0;
  const upstream = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
    const url = new URL(req.url), path = url.pathname;
    const lost = async (value: unknown) => { if (hold) await new Promise(() => {}); return Response.json(value); };
    if (req.method === "PUT") {
      const body = await req.json(); summary = body.fields.summary; fieldWrites++;
      if (hold) await new Promise(() => {});
      return new Response(null, { status: 204 });
    }
    if (path.endsWith("/myself")) return Response.json({ accountId: "me" });
    if (path.endsWith("/issuetypes")) return Response.json({ issueTypes: [{ name: "Task", hierarchyLevel: 0 }] });
    if (path.endsWith("/search/jql")) return Response.json({ issues });
    if (path === "/rest/api/3/issue" && req.method === "POST") {
      const body = await req.json();
      const issue = { key: `TEST-${100 + issues.length}`, properties: body.properties ?? [] };
      issues.push(issue); return lost({ key: issue.key });
    }
    if (path.endsWith("/comment")) {
      if (req.method === "GET") return Response.json({ comments, total: comments.length });
      const body = await req.json(), comment = { id: String(900 + comments.length), properties: body.properties ?? [] };
      comments.push(comment); return lost(comment);
    }
    if (/\/comment\/\d+$/.test(path)) return Response.json(comments.find(c => path.endsWith(c.id)));
    if (path.endsWith("/attachments")) {
      const form = await req.formData(), file = form.get("file");
      if (!(file instanceof File)) return new Response(null, { status: 400 });
      const attachment = { id: String(700 + attachments.length), filename: file.name, size: file.size, author: { accountId: "me" }, created: new Date().toISOString() };
      attachments.push(attachment); return lost([attachment]);
    }
    return Response.json({ id: "1", fields: { summary, attachment: attachments } });
  } });
  const wait = async <T>(read: () => Promise<T | undefined>): Promise<T> => {
    for (let n = 0; n < 500; n++) { const value = await read(); if (value !== undefined) return value; await Bun.sleep(10); }
    throw new Error("Recovery timed out");
  };
  const start = async (held = false) => {
    const child = Bun.spawn(["bun", "scripts/fixtures/write-recovery.ts"], {
      env: { ...process.env, RECOVERY_DB: join(dir, "user.db"), RECOVERY_JIRA: upstream.url.origin, RECOVERY_HELD: held ? "1" : "0" }, stdout: "pipe", stderr: "inherit",
    });
    children.push(child);
    const reader = child.stdout.getReader(), line = await reader.read();
    const port = Number(new TextDecoder().decode(line.value).trim());
    if (!port) throw new Error("Child did not start");
    return { child, url: `http://127.0.0.1:${port}` };
  };
  const kill = async (server: Awaited<ReturnType<typeof start>>) => { server.child.kill("SIGKILL"); await server.child.exited; };
  const submit = (url: string, id: string, input: WriteSubmission, bytes?: number[]) => fetch(url, { method: "POST", body: JSON.stringify({ id, input, bytes }) });
  const completed = (url: string, id: string) => wait(async () => {
    const row = await (await fetch(`${url}/${id}`)).json();
    return row?.state === "completed" ? row : undefined;
  });
  const create: WriteSubmission = { kind: "ops", key: "TEST-NEW1", ops: [{ op: "create", fields: { project: "TEST", summary: "Synthetic" }, client: "crash-create" }], settle: false, resend: false };
  try {
    let server = await start(true);
    expect((await submit(server.url, "before-apply", create)).status).toBe(202);
    expect(issues).toHaveLength(0);
    await kill(server); server = await start();
    await completed(server.url, "before-apply");
    expect(issues).toHaveLength(1);
    await kill(server);
    const cases: { id: string; input: WriteSubmission; count: () => number; bytes?: number[] }[] = [
      { id: "fields", input: { ...create, key: "TEST-1", ops: [{ op: "fields", fields: { summary: "Changed before crash" } }] }, count: () => fieldWrites },
      { id: "create", input: { ...create, key: "TEST-NEW2", ops: [{ op: "create", fields: { project: "TEST", summary: "Lost answer" }, client: "lost-create" }] }, count: () => issues.length },
      { id: "comment", input: { ...create, key: "TEST-1", ops: [{ op: "comment", ref: "local-1", client: "lost-comment", body: { type: "doc", version: 1, content: [] } }] }, count: () => comments.length },
      { id: "upload", input: { kind: "upload", key: "TEST-1", client: "lost-upload", name: "bytes.txt", type: "text/plain", digest: "test" }, bytes: [1, 2, 3], count: () => attachments.length },
    ];
    for (const scenario of cases) {
      server = await start(); hold = true;
      const before = scenario.count();
      expect((await submit(server.url, scenario.id, scenario.input, scenario.bytes)).status).toBe(202);
      await wait(async () => scenario.count() === before + 1 ? true : undefined);
      await kill(server); hold = false; server = await start();
      const row = await completed(server.url, scenario.id);
      expect(row.result.error).toBeUndefined();
      await submit(server.url, scenario.id, scenario.input, scenario.bytes);
      await completed(server.url, scenario.id);
      expect(scenario.count()).toBe(before + 1);
      await kill(server);
    }
  } finally {
    for (const child of children) { if (child.exitCode === null) child.kill("SIGKILL"); await child.exited; }
    upstream.stop(true); rmSync(dir, { recursive: true, force: true });
  }
}, 20000);
