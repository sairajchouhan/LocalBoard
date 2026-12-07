import { SITE } from "../scripts/personal-jira";
import { REAL_PORT as PORT } from "../playwright.config";

/** Runs once the server listens: it must be on the configured sandbox Jira site and writable, with synced issues. */
export default async () => {
  const at = `http://127.0.0.1:${PORT}`;
  const client = await (await fetch(`${at}/api/client`)).json();
  if (client.site !== SITE || client.writable !== true)
    throw new Error(`refusing: :${PORT} is on ${client.site} (writable ${client.writable}), not a writable ${SITE}`);
  for (let waited = 0; waited < 120_000; waited += 1000) {
    const issues = await (await fetch(`${at}/api/issues`)).json();
    if (Array.isArray(issues) && issues.length) return;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`:${PORT} holds no issues after 120 s: no boards are chosen, or the first sync failed`);
};
