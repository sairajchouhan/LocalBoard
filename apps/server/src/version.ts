import pkg from "../../../package.json";

// scripts/build-binary.ts stamps the release version here; source runs use package.json.
export const SERVER_VERSION = process.env.LOCALBOARD_BUILD_VERSION || pkg.version;
