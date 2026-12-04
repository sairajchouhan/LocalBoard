import { join } from "node:path";
import { loadCredentialsEnv } from "@/cli/env";
import { configuration, withAddedBoard } from "./config";
import { canWrite } from "./jira";
import { readSettingsSync } from "./server-config";
import { saveInstanceSetup } from "./setup-service";
import { siteWorkspaceName } from "@/shared/workspace-avatar";

export function openServerProfile(id: string, home: string, env: NodeJS.ProcessEnv = {}) {
  const settingsPath = join(home, "settings.json");
  const cacheFile = env.JIRA_CACHE || join(home, "cache.db");
  const userFile = env.LOCALBOARD_USER_DB || join(home, "user.db");
  const tripsFile = env.JIRA_TRIPS || join(home, "trips.jsonl");
  let settings = readSettingsSync(home);
  const credentials = { ...env };
  loadCredentialsEnv(home, credentials);
  const getConfiguration = () => configuration(credentials, settings);

  return {
    id,
    cacheFile,
    userFile,
    tripsFile,
    get label() {
      return settings.name || (settings.site ? siteWorkspaceName(settings.site) : "") || (id === "default" ? "Default" : id);
    },
    configuration: getConfiguration,
    configured() {
      try {
        getConfiguration();
        return true;
      } catch {
        return false;
      }
    },
    writable: (site: string) => canWrite(site, settings, env),
    currentSettings: () => settings,
    envToken: () => credentials.JIRA_TOKEN,
    defaults: () => ({
      site: credentials.JIRA_URL || settings.site || "",
      email: credentials.JIRA_EMAIL || "",
      hasToken: Boolean(credentials.JIRA_TOKEN?.trim()),
      boards: settings.boards ?? [],
      writes: settings.writes !== false,
    }),
    async saveSetup(account: { email: string; token: string }, next: typeof settings) {
      await saveInstanceSetup(account, next, home);
      settings = next;
      credentials.JIRA_EMAIL = account.email;
      credentials.JIRA_TOKEN = account.token;
      delete credentials.JIRA_URL;
      delete credentials.JIRA_BOARDS;
    },
    async saveAddedBoard(board: number, edit = withAddedBoard) {
      const file = Bun.file(settingsPath);
      const saved = edit(await file.exists() ? await file.json() : {}, getConfiguration().site, board);
      await Bun.write(file, JSON.stringify(saved, null, 2) + "\n");
      settings = saved;
    },
  };
}

export type ServerProfile = ReturnType<typeof openServerProfile>;
