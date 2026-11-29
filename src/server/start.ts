import { serve, type Server } from "bun";
import index from "@/client/index.html";
import {
  configuredPort,
  instanceHome,
  instanceSetupDefaults,
  isConfigured,
  loadLocalSettingsFromDisk,
  localSettings,
} from "./server-config";
import {
  connectJiraAccount,
  saveInstanceSetup,
  searchSetupBoards,
  verifySetupBoards,
} from "./setup-service";
import { createSetupRoutes } from "./setup-routes";

/** Starts better-jira on 127.0.0.1: either the full configured mirror, or setup mode that hot-reloads into the mirror. */
export async function startServer(): Promise<Server<undefined>> {
  try {
    instanceHome();
  } catch (error) {
    console.error(`better-jira can't start: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
  loadLocalSettingsFromDisk();

  const development = process.env.NODE_ENV !== "production" && { hmr: true, console: true };
  let server!: Server<undefined>;

  if (isConfigured()) {
    const { startRuntime } = await import("./runtime");
    const routes = await startRuntime(() => server);
    server = serve({
      hostname: "127.0.0.1",
      port: configuredPort(),
      idleTimeout: 60,
      routes,
      development,
    });
    console.log(`better-jira on ${server.url}`);
    return server;
  }

  server = serve({
    hostname: "127.0.0.1",
    port: configuredPort(),
    idleTimeout: 60,
    routes: createSetupRoutes({
      index,
      defaults: instanceSetupDefaults,
      envToken: () => process.env.JIRA_TOKEN,
      currentSettings: () => localSettings,
      connect: connectJiraAccount,
      searchBoards: searchSetupBoards,
      verifyBoards: verifySetupBoards,
      saveSetup: saveInstanceSetup,
      reloadRuntime: async () => {
        const { startRuntime } = await import("./runtime");
        server.reload({ routes: await startRuntime(() => server) });
      },
    }),
    development,
  });
  console.log(`better-jira setup on ${server.url}`);
  return server;
}
