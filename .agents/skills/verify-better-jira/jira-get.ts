/** Read-only GET on the personal sandbox Jira's REST API, authenticated exactly as the app is: from that workspace's own
 *  credential store (Keychain, else its `credentials.env`), read into this process only and never printed.
 *  `verify.sh jira` calls this after validating the site, so it can only ever reach the sandbox.
 *    bun .agents/skills/verify-better-jira/jira-get.ts <site> <api-path> */
import { resolveInstancePaths } from "@localboard/server/cli/env";
import { credentialProfileKey, readCredentials } from "@localboard/server/credentials";

const WORK_SITE = "contentstack.atlassian.net";

function refuse(problem: string): never {
  console.error(`verify: ${problem}`);
  process.exit(1);
}

const [siteArg, ...rest] = process.argv.slice(2);
const apiPath = rest.join(" ");
const site = (siteArg ?? "").replace(/\/+$/, "");
if (!site || !apiPath.startsWith("/rest/")) {
  refuse("usage: jira-get.ts <site> /rest/api/3/...");
}
const host = new URL(site).hostname;
if (host === WORK_SITE || !host.endsWith(".atlassian.net")) {
  refuse(`refusing to read ${host}: only the personal sandbox Jira may be read`);
}

const { instanceDir } = resolveInstancePaths({ instance: "personal" });
const stored = await readCredentials(credentialProfileKey(instanceDir), {});
if (!stored) {
  refuse(`no credentials stored for the personal workspace (${host}). Reconnect it in the app.`);
}

const response = await fetch(site + apiPath, {
  headers: {
    Authorization: `Basic ${btoa(`${stored.email}:${stored.token}`)}`,
    Accept: "application/json",
  },
});
const text = await response.text();
if (!response.ok) {
  refuse(`Jira GET ${apiPath} answered ${response.status}: ${text.slice(0, 500)}`);
}
console.log(JSON.stringify(text ? JSON.parse(text) : null, null, 1));
