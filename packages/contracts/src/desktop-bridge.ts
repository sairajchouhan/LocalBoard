import type { ServerReadiness } from "./readiness";

export const DESKTOP_SERVER_INFO = "localboard:server-info";

export type DesktopBridge = {
  serverInfo(): Promise<ServerReadiness>;
};
