import { serve, type Server, type Serve } from "bun";
import { mkdir, readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import index from "@/client/index.html";
import { localOnly } from "@/shared/local-request";
import { configuredPort, instanceHome, loadLocalSettingsFromDisk } from "./server-config";
import { profileDirectories } from "./instance-files";
import { openServerProfile, type ServerProfile } from "./server-profile";
import { connectJiraAccount, searchSetupBoards, verifySetupBoards } from "./setup-service";
import { createSetupRoutes } from "./setup-routes";
import { startRuntime } from "./runtime";

const validProfileId = /^[a-z0-9][a-z0-9-]{0,59}$/;
const missingApi = localOnly(() => new Response("Unknown Localboard API or profile", { status: 404 }));

export async function startServer(options: { port?: number } = {}): Promise<Server<undefined>> {
  const home = instanceHome();
  loadLocalSettingsFromDisk();
  // The default profile's cache may point elsewhere (the CLI's platform cache root); named profiles live beside it.
  const cacheRoot = process.env.JIRA_CACHE ? dirname(resolve(process.env.JIRA_CACHE)) : home;
  const profileRoot = join(home, "profiles");
  const serverId = String(Bun.hash(resolve(home)));
  const profileEnv = {
    NODE_ENV: process.env.NODE_ENV,
    JIRA_WRITES: process.env.JIRA_WRITES === "off" ? "off" : undefined,
  };
  const profiles = new Map<string, ServerProfile>();
  type Routes = Awaited<ReturnType<typeof startRuntime>> | ReturnType<typeof createSetupRoutes<typeof index>>;
  const profileRoutes = new Map<string, Routes>();
  let server: Server<undefined>;

  const routes = (): Serve.Routes<undefined, string> => {
    const all = {
      "/*": index,
      "/api/*": missingApi,
      "/api/profiles": {
        GET: localOnly(() => Response.json({
          serverId,
          profiles: [...profiles.values()].map(({ id, label }) => ({ id, label })),
        }, { headers: { "Cache-Control": "no-store" } })),
        POST: localOnly(addProfile),
      },
    };
    for (const [id, entries] of profileRoutes) {
      for (const [path, handler] of Object.entries(entries)) {
        if (path === "/*") continue;
        if (id === "default") Object.assign(all, { [path]: handler });
        if (path.startsWith("/api/")) {
          Object.assign(all, { [`/api/p/${id}${path.slice(4)}`]: handler });
        }
      }
    }
    return all;
  };

  const install = async (profile: ServerProfile) => {
    const setup = () => createSetupRoutes({
      index,
      profileId: profile.id,
      defaults: profile.defaults,
      envToken: profile.envToken,
      currentSettings: profile.currentSettings,
      connect: connectJiraAccount,
      searchBoards: searchSetupBoards,
      verifyBoards: verifySetupBoards,
      saveSetup: profile.saveSetup,
      reloadRuntime: async () => {
        profileRoutes.set(profile.id, await startRuntime(profile, () => server));
        server.reload({ routes: routes() });
      },
    });
    if (!profile.configured()) {
      profileRoutes.set(profile.id, setup());
      return;
    }
    try {
      profileRoutes.set(profile.id, await startRuntime(profile, () => server));
    } catch (error) {
      console.error(`[profile ${profile.id}] Could not start`, error);
      profileRoutes.set(profile.id, {
        ...setup(),
        "/api/client": localOnly(() => Response.json({
          profileId: profile.id,
          error: "Could not start this Jira profile. Check its connection and local data.",
        }, { status: 503 })),
      });
    }
  };

  async function addProfile(req: Request): Promise<Response> {
    const body: unknown = await req.json().catch(() => null);
    const name = body && typeof body === "object" && "name" in body && typeof body.name === "string"
      ? body.name.trim() : "";
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    if (name.length > 80 || !validProfileId.test(id)) {
      return Response.json({ error: "Enter a profile name with letters or numbers." }, { status: 422 });
    }
    if (profiles.has(id)) {
      return Response.json({ error: "A profile with that name already exists." }, { status: 409 });
    }
    const directory = join(profileRoot, id);
    await mkdir(profileRoot, { recursive: true, mode: 0o700 });
    try {
      await mkdir(directory, { mode: 0o700 });
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "EEXIST") {
        return Response.json({ error: "A profile with that name already exists." }, { status: 409 });
      }
      throw error;
    }
    await Bun.write(join(directory, "settings.json"), JSON.stringify({ name }) + "\n");
    const cache = join(cacheRoot, "profiles", id);
    const profile = await openServerProfile(id, directory, cache, profileEnv);
    await install(profile);
    profiles.set(id, profile);
    server.reload({ routes: routes() });
    return Response.json({ id }, { status: 201 });
  }

  const defaultDirs = profileDirectories(home, cacheRoot, "default");
  profiles.set(
    "default",
    await openServerProfile("default", defaultDirs.dataDir, defaultDirs.cacheDir, process.env),
  );
  const directories = await readdir(profileRoot, { withFileTypes: true }).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  for (const directory of directories) {
    if (directory.isDirectory() && directory.name !== "default" && validProfileId.test(directory.name)) {
      const dirs = profileDirectories(home, cacheRoot, directory.name);
      profiles.set(
        directory.name,
        await openServerProfile(directory.name, dirs.dataDir, dirs.cacheDir, profileEnv),
      );
    }
  }
  await Promise.all([...profiles.values()].map(install));
  server = serve({
    hostname: "127.0.0.1",
    port: options.port ?? configuredPort(),
    idleTimeout: 60,
    routes: routes(),
    development: process.env.NODE_ENV !== "production" && { hmr: true, console: true },
  });
  console.log(`localboard on ${server.url}`);
  return server;
}
