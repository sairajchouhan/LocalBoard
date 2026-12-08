import { JiraError, JiraTimeout } from "./jira";
import { jiraProblem, NotJiraAnswer } from "./jira-problem";

const READ_TIMEOUT_MS = 20_000;

export type SetupFetch = (url: string, init: RequestInit) => Promise<Response>;

/** Setup only reads Jira. Keep its transport and error handling the same in the wizard and the shell. */
export function setupReader(
  account: { site: string; email: string; token: string },
  fetchImpl: SetupFetch,
  Failure: new (message: string, options: ErrorOptions) => Error = Error,
) {
  const { site, email, token } = account;
  const auth = `Basic ${btoa(`${email}:${token}`)}`;
  return async <T = unknown>(path: string, board?: number): Promise<T> => {
    try {
      let response: Response;
      try {
        response = await fetchImpl(`${site}${path}`, {
          headers: { Authorization: auth, Accept: "application/json" },
          signal: AbortSignal.timeout(READ_TIMEOUT_MS),
        });
      } catch (error) {
        if (error instanceof DOMException && error.name === "TimeoutError")
          throw new JiraTimeout("GET", path, READ_TIMEOUT_MS);
        throw error;
      }
      const text = await response.text();
      if (!response.ok) throw new JiraError("GET", path, response.status, text);
      try {
        return JSON.parse(text) as T;
      } catch {
        throw new NotJiraAnswer(path);
      }
    } catch (error) {
      throw new Failure(jiraProblem(error, site, board), { cause: error });
    }
  };
}

/** Verify access to the board and the configuration the mirror needs. */
export async function readSetupBoard(read: ReturnType<typeof setupReader>, id: number) {
  const path = `/rest/agile/1.0/board/${id}`;
  const board = await read<{ name: string; location?: { projectKey?: string } }>(path, id);
  await read(`${path}/configuration`, id);
  return board;
}

/** A separate read without credentials distinguishes a Jira site from the wrong host after a 401. */
export function answersAsJiraSite(site: string, fetchImpl: SetupFetch): Promise<boolean> {
  return fetchImpl(`${site}/rest/api/3/serverInfo`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(READ_TIMEOUT_MS),
  }).then(
    async (response) => {
      if (!response.ok) return false;
      const info: unknown = await response.json();
      return !!info && typeof info === "object" && "baseUrl" in info && typeof info.baseUrl === "string";
    },
    () => false,
  );
}
