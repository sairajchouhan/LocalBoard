/**
 * A synthetic Jira Cloud site on loopback HTTPS for `bun run dev:desktop`. The app keeps its production Jira transport;
 * only the remote end is fake. Response shapes follow e2e/profile-server.ts. Keys, names and text are made up.
 */
import { join } from "node:path";

export type DesktopJira = {
  /** The https site origin to save as the profile's `site`. */
  site: string;
  /** The self-signed certificate, for the child's NODE_EXTRA_CA_CERTS only. */
  caFile: string;
  email: string;
  token: string;
  stop(): Promise<void>;
};

export const SYNTHETIC_ISSUE_TITLE = "Synthetic desktop issue";
const EMAIL = "desktop@example.test";
const TOKEN = "fixture-desktop-token";

async function selfSignedCertificate(directory: string): Promise<{ cert: string; key: string }> {
  const cert = join(directory, "cert.pem");
  const key = join(directory, "key.pem");
  const openssl = Bun.spawn([
    "openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-sha256", "-days", "1",
    "-subj", "/CN=127.0.0.1",
    "-addext", "subjectAltName=IP:127.0.0.1,DNS:localhost",
    "-keyout", key, "-out", cert,
  ], { stdin: "ignore", stdout: "ignore", stderr: "pipe" });
  if (await openssl.exited !== 0) {
    throw new Error(`openssl could not create the fixture certificate:\n${await new Response(openssl.stderr).text()}`);
  }
  return { cert, key };
}

export async function startDesktopJira(directory: string): Promise<DesktopJira> {
  const { cert, key } = await selfSignedCertificate(directory);
  const expectedAuth = `Basic ${btoa(`${EMAIL}:${TOKEN}`)}`;
  const status = { id: "1", name: "To Do", statusCategory: { key: "new", name: "To Do" } };
  const board = { id: 1, name: "Synthetic board", location: { projectKey: "SYN", projectId: 1, name: "Synthetic" } };
  const issue = {
    id: "1", key: "SYN-1",
    fields: {
      summary: SYNTHETIC_ISSUE_TITLE,
      labels: [],
      status,
      issuetype: { id: "1", name: "Task", hierarchyLevel: 0 },
      project: { id: "1", key: "SYN", name: "Synthetic" },
      updated: "2026-01-01T00:00:00.000Z",
      created: "2026-01-01T00:00:00.000Z",
    },
  };

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    tls: { cert: Bun.file(cert), key: Bun.file(key) },
    fetch(req) {
      const path = new URL(req.url).pathname;
      if (path === "/_edge/tenant_info") return Response.json({});
      if (req.headers.get("Authorization") !== expectedAuth) return new Response(null, { status: 401 });
      // Only GET reads are answered; anything else falls through to 404 like e2e/profile-server.ts (writes stay off).
      if (req.method !== "GET") {
        console.error(`dev:desktop fixture has no ${req.method} ${path}`);
        return new Response(null, { status: 404 });
      }
      if (path === "/rest/api/3/myself") return Response.json({ accountId: "1", displayName: "Desktop Dev" });
      if (path === "/rest/api/3/field") return Response.json([]);
      if (path === "/rest/api/3/status") return Response.json([status]);
      if (path === "/rest/agile/1.0/board") return Response.json({ values: [board], isLast: true });
      if (path === "/rest/agile/1.0/board/1") return Response.json(board);
      if (path === "/rest/agile/1.0/board/1/configuration") {
        return Response.json({ ...board, columnConfig: { columns: [{ name: status.name, statuses: [{ id: status.id }] }] } });
      }
      if (path === "/rest/agile/1.0/board/1/issue") return Response.json({ total: 1, issues: [issue] });
      if (path === "/rest/api/3/issue/SYN-1") return Response.json(issue);
      return new Response(null, { status: 404 });
    },
  });

  return {
    site: `https://127.0.0.1:${server.port}`,
    caFile: cert,
    email: EMAIL,
    token: TOKEN,
    stop: () => server.stop(true),
  };
}
