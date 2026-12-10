/** Read-only GET on the personal sandbox Jira's REST API, authenticated from the dev profile's own private credential
 *  record, read into this process only and never printed. `personalAuth` refuses the work Jira.
 *    bun .agents/skills/verify-better-jira/jira-get.ts <api-path> */
import { personalJira } from "../../../scripts/personal-jira";

const apiPath = process.argv.slice(2).join(" ");
if (!apiPath.startsWith("/rest/")) {
  console.error("verify: usage: jira-get.ts /rest/api/3/...");
  process.exit(1);
}
try {
  console.log(JSON.stringify(await personalJira(apiPath), null, 1));
} catch (error) {
  console.error(`verify: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}
