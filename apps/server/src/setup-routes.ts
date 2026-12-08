import { localApiRoutes, localOnly } from "@localboard/shared/local-request";
import type { LocalSettings } from "./config";
import type { CredentialImport, Credentials } from "./credentials";
import type { LegacySource } from "./legacy-credentials";
import { TOKEN_PAGE } from "./jira-problem";
import {
  normalizeSiteInput,
  type connectJiraAccount,
  type saveInstanceSetup,
  type searchSetupBoards,
  type verifySetupBoards,
} from "./setup-service";

export type SetupDefaults = {
  site: string;
  email: string;
  hasToken: boolean;
  boards: number[];
  writes: boolean;
  /** Which explicit imports setup may offer; decided without reading either store. */
  credentialImport?: { keychain: boolean; file: boolean };
};

type Connected = Awaited<ReturnType<typeof connectJiraAccount>>;

export type SetupRoutesDeps<Index> = {
  index: Index;
  profileId?: string;
  defaults: () => SetupDefaults;
  envToken: () => string | undefined;
  currentSettings: () => LocalSettings;
  connect: typeof connectJiraAccount;
  searchBoards: typeof searchSetupBoards;
  verifyBoards: typeof verifySetupBoards;
  saveSetup: typeof saveInstanceSetup;
  importLegacy?: (
    source: LegacySource,
    verify: (credentials: Credentials) => Promise<Connected>,
  ) => Promise<CredentialImport<Connected>>;
  /** True once site, boards and credential are all present, so an import can launch straight into the board. */
  configured?: () => boolean;
  reloadRuntime: () => Promise<void>;
  log?: (message: string) => void;
};

export function createSetupRoutes<Index>(deps: SetupRoutesDeps<Index>) {
  let completing = false;
  const setupPayload = () => ({
    needsSetup: true as const,
    profileId: deps.profileId,
    ...deps.defaults(),
    tokenPage: TOKEN_PAGE,
  });
  const resolveToken = (given: unknown) =>
    typeof given === "string" && given.trim() ? given.trim() : (deps.envToken()?.trim() ?? "");

  return localApiRoutes({
    "/*": deps.index,
    "/api/client": localOnly(() => Response.json(setupPayload())),
    "/api/setup/status": localOnly(() => Response.json(setupPayload())),
    "/api/setup/connect": {
      POST: localOnly(async (req: Request) => {
        try {
          const body = (await req.json().catch(() => ({}))) as {
            site?: unknown;
            email?: unknown;
            token?: unknown;
          };
          const result = await deps.connect({
            site: typeof body.site === "string" ? body.site : "",
            email: typeof body.email === "string" ? body.email : "",
            token: resolveToken(body.token),
          });
          return Response.json(result);
        } catch (error) {
          return Response.json(
            { error: error instanceof Error ? error.message : "Could not connect to Jira." },
            { status: 422 },
          );
        }
      }),
    },
    "/api/setup/boards": {
      POST: localOnly(async (req: Request) => {
        try {
          const body = (await req.json().catch(() => ({}))) as {
            site?: unknown;
            email?: unknown;
            token?: unknown;
            name?: unknown;
          };
          const result = await deps.searchBoards({
            site: typeof body.site === "string" ? body.site : "",
            email: typeof body.email === "string" ? body.email : "",
            token: resolveToken(body.token),
            name: typeof body.name === "string" ? body.name : "",
          });
          return Response.json(result);
        } catch (error) {
          return Response.json(
            { error: error instanceof Error ? error.message : "Could not search Jira boards." },
            { status: 422 },
          );
        }
      }),
    },
    "/api/setup/import": {
      POST: localOnly(async (req: Request) => {
        if (!deps.importLegacy) return Response.json({ error: "Import is not available here." }, { status: 404 });
        if (completing) return Response.json({ error: "Setup is already finishing." }, { status: 409 });
        completing = true;
        const profile = deps.profileId ?? "default";
        try {
          const body = (await req.json().catch(() => ({}))) as { source?: unknown; site?: unknown };
          const source = body.source === "keychain" || body.source === "file" ? body.source : null;
          if (!source) return Response.json({ error: "Choose what to import." }, { status: 400 });
          const given = typeof body.site === "string" && body.site.trim() ? body.site : deps.currentSettings().site ?? "";
          const site = normalizeSiteInput(given);
          const result = await deps.importLegacy(source, (credentials) => deps.connect({ site, ...credentials }));
          const from = source === "keychain" ? "the Keychain" : "credentials.env";
          if (result.status === "missing") {
            return Response.json({ error: `No saved LocalBoard credential for profile "${profile}" in ${from}. Paste an API token instead.` }, { status: 422 });
          }
          if (result.status === "denied") {
            return Response.json({ error: `LocalBoard was not allowed to read ${from} for profile "${profile}". Paste an API token instead.` }, { status: 422 });
          }
          (deps.log ?? console.log)(`[setup] profile ${profile}: credential ${result.status === "imported" ? `imported from ${from}` : "already saved"}`);
          if (deps.configured?.()) {
            await deps.reloadRuntime();
            return Response.json({ ok: true, launched: true });
          }
          const connected = result.status === "imported" ? result.verified : await deps.connect({ site, ...result.credentials });
          return Response.json({ ok: true, launched: false, email: result.credentials.email, ...connected });
        } catch (error) {
          return Response.json(
            { error: error instanceof Error ? error.message : "Could not import the saved credential." },
            { status: 422 },
          );
        } finally {
          completing = false;
        }
      }),
    },
    "/api/setup/complete": {
      POST: localOnly(async (req: Request) => {
        if (completing) {
          return Response.json({ error: "Setup is already finishing." }, { status: 409 });
        }
        completing = true;
        try {
          const body = (await req.json().catch(() => ({}))) as {
            site?: unknown;
            email?: unknown;
            token?: unknown;
            boards?: unknown;
            writes?: unknown;
          };
          const site = normalizeSiteInput(typeof body.site === "string" ? body.site : "");
          const email = typeof body.email === "string" ? body.email.trim() : "";
          const token = resolveToken(body.token);
          const rawBoards = Array.isArray(body.boards)
            ? body.boards.filter((b): b is number | string => typeof b === "number" || typeof b === "string")
            : [];
          const boards = await deps.verifyBoards({ site, email, token, boards: rawBoards });
          const writes = body.writes !== false;
          await deps.saveSetup(
            { email, token },
            { ...deps.currentSettings(), site, boards, writes },
          );
          await deps.reloadRuntime();
          (deps.log ?? console.log)(
            `[setup] configured ${new URL(site).host} (${boards.length} space${boards.length === 1 ? "" : "s"})`,
          );
          return Response.json({ ok: true, site, boards, writes });
        } catch (error) {
          return Response.json(
            { error: error instanceof Error ? error.message : "Could not complete setup." },
            { status: 422 },
          );
        } finally {
          completing = false;
        }
      }),
    },
  });
}
