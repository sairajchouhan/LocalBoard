import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseEnvText } from "./cli/env";

/** The Jira account's secret pair. It is never written to SQLite, JSON responses, exports, logs or browser storage. */
export type Credentials = { email: string; token: string };

const FILE = "credentials.env";
const LEGACY_FILE = ".env";
const DEFAULT_SERVICE = "LocalBoard";
const LEGACY_SERVICE = "Localboard";

/** Stable id for a profile folder: the Keychain account name and the file store's folder. */
export function credentialProfileKey(profileDir: string): string {
  return resolve(profileDir);
}

function service(): string {
  return process.env.LOCALBOARD_KEYCHAIN_SERVICE?.trim() || DEFAULT_SERVICE;
}

/** macOS keeps secrets in the Keychain; `LOCALBOARD_CREDENTIAL_STORE=file` pins tests and CI to the file store. */
function useKeychain(): boolean {
  return (
    process.platform === "darwin" &&
    process.env.LOCALBOARD_CREDENTIAL_STORE?.trim().toLowerCase() !== "file" &&
    typeof Bun !== "undefined" &&
    typeof Bun.secrets?.get === "function"
  );
}

function fromEnvironment(env: NodeJS.ProcessEnv): Credentials | null {
  const email = env.JIRA_EMAIL?.trim();
  const token = env.JIRA_TOKEN?.trim();
  return email && token ? { email, token } : null;
}

function fromFields(email: unknown, token: unknown): Credentials | null {
  return typeof email === "string" && email.trim() && typeof token === "string" && token.trim()
    ? { email: email.trim(), token: token.trim() }
    : null;
}

function decode(value: string): Credentials | null {
  try {
    const parsed = JSON.parse(value) as { email?: unknown; token?: unknown };
    return fromFields(parsed.email, parsed.token);
  } catch {
    return null;
  }
}

async function readFileCredentials(profileKey: string): Promise<Credentials | null> {
  for (const name of [FILE, LEGACY_FILE]) {
    const text = await readFile(join(profileKey, name), "utf8").catch(() => null);
    if (text === null) continue;
    const env = parseEnvText(text);
    const credentials = fromFields(env.JIRA_EMAIL, env.JIRA_TOKEN);
    if (credentials) return credentials;
  }
  return null;
}

function legacyKeychainEntries(activeService: string, profileKey: string): Array<{ service: string; name: string }> {
  if (activeService !== DEFAULT_SERVICE) return [];
  const legacyKey = profileKey.replace(/\/LocalBoard(\/|$)/, "/Localboard$1");
  const entries: Array<{ service: string; name: string }> = [{ service: LEGACY_SERVICE, name: profileKey }];
  if (legacyKey !== profileKey) {
    entries.push({ service: LEGACY_SERVICE, name: legacyKey }, { service: DEFAULT_SERVICE, name: legacyKey });
  }
  return entries;
}

/**
 * The given environment wins (headless and CI); else the macOS Keychain, else the profile's `credentials.env`.
 * Callers pass only their own profile's environment, never the whole shell, so one profile's token cannot serve another.
 */
export async function readCredentials(profileKey: string, env: NodeJS.ProcessEnv): Promise<Credentials | null> {
  const fromEnv = fromEnvironment(env);
  if (fromEnv) return fromEnv;
  if (useKeychain()) {
    const activeService = service();
    const value = await Bun.secrets.get({ service: activeService, name: profileKey }).catch(() => null);
    const stored = value ? decode(value) : null;
    if (stored) return stored;
    for (const legacy of legacyKeychainEntries(activeService, profileKey)) {
      const legacyValue = await Bun.secrets.get(legacy).catch(() => null);
      const migrated = legacyValue ? decode(legacyValue) : null;
      if (!migrated) continue;
      try {
        await Bun.secrets.set({ service: activeService, name: profileKey, value: JSON.stringify(migrated) });
        await Bun.secrets.delete(legacy).catch(() => {});
      } catch {
        // Keep returning the read credentials even if the background migration write failed.
      }
      return migrated;
    }
  }
  return readFileCredentials(profileKey);
}

/** Saves the account's email and token to the Keychain on macOS, or to `credentials.env` (`0600`) elsewhere. */
export async function saveCredentials(profileKey: string, credentials: Credentials): Promise<void> {
  const { email, token } = credentials;
  if (useKeychain()) {
    await Bun.secrets.set({ service: service(), name: profileKey, value: JSON.stringify({ email, token }) });
    return;
  }
  await mkdir(profileKey, { recursive: true, mode: 0o700 });
  const path = join(profileKey, FILE);
  await writeFile(path, `JIRA_EMAIL=${JSON.stringify(email)}\nJIRA_TOKEN=${JSON.stringify(token)}\n`, {
    mode: 0o600,
  });
  await chmod(path, 0o600);
}

/** Removes the stored pair (the file store only for the file it owns, never a legacy `.env`). */
export async function deleteCredentials(profileKey: string): Promise<void> {
  if (useKeychain()) {
    const activeService = service();
    await Bun.secrets.delete({ service: activeService, name: profileKey });
    for (const legacy of legacyKeychainEntries(activeService, profileKey)) {
      await Bun.secrets.delete(legacy).catch(() => {});
    }
    return;
  }
  await rm(join(profileKey, FILE), { force: true });
}

/** Where this profile's secrets live, for `localboard status` (never the secret itself). */
export function credentialsLocation(profileKey: string): string {
  return useKeychain() ? `macOS Keychain (${service()})` : join(profileKey, FILE);
}
