import { startOrDiscover } from "../cli/index";
import { readSavedPort, resolveInstancePaths } from "../cli/env";
import { DEFAULT_PORT, portNumber } from "./config";

const paths = resolveInstancePaths();
const pinned = portNumber(Number(process.env.PORT));
const { url, started } = await startOrDiscover({
  paths, port: pinned ?? readSavedPort(paths.appRoot) ?? DEFAULT_PORT,
  fallback: pinned === undefined, profileId: "default", development: process.env.NODE_ENV !== "production",
});
if (!started) console.log(`localboard is already running on ${url}`);
