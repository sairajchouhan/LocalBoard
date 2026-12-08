import { join, resolve } from "node:path";
import {
  readLegacyCredentials,
  removeLegacyCredentials,
  type LegacyCleanup,
  type LegacyKeyStore,
  type LegacySource,
} from "./legacy-credentials";
import { createSecretStore, type SecretStoreHooks } from "./secret-store";

/** The Jira account's secret pair. It is never written to SQLite, JSON responses, exports, logs or browser storage. */
export type Credentials = { email: string; token: string };

/** Where the pair came from before the file store, and whether its old copy was cleaned up. Not secret. */
export type CredentialMigration = {
  source: LegacySource;
  importedAt: string;
  cleanup?: { status: LegacyCleanup["status"]; at: string };
};

type CredentialRecord = Credentials & { version: 1; savedAt: string; migration?: CredentialMigration };

const SECRETS_DIR = "secrets";
const RECORD = "jira-credential";

/** Stable id for a profile folder; its private record lives under `<profileKey>/secrets/`. */
export function credentialProfileKey(profileDir: string): string {
  return resolve(profileDir);
}

/** Where this profile's record lives, for `localboard status` (never the secret itself). */
export function credentialsLocation(profileKey: string): string {
  return join(profileKey, SECRETS_DIR, `${RECORD}.bin`);
}

let storeHooks: SecretStoreHooks = {};
/** Test seam for the interrupted-write checks. */
export function setCredentialStoreHooks(hooks: SecretStoreHooks): void {
  storeHooks = hooks;
}
const store = (profileKey: string) => createSecretStore(join(profileKey, SECRETS_DIR), storeHooks);

// The owning server is the only writer of a profile's record (its app-root lock); this chain orders its own writes.
const chains = new Map<string, Promise<unknown>>();
function serialized<T>(profileKey: string, task: () => Promise<T>): Promise<T> {
  const previous = chains.get(profileKey) ?? Promise.resolve();
  const next = previous.catch(() => {}).then(task);
  const tail = next.catch(() => {});
  chains.set(profileKey, tail);
  void tail.then(() => {
    if (chains.get(profileKey) === tail) chains.delete(profileKey);
  });
  return next;
}

function fromFields(email: unknown, token: unknown): Credentials | null {
  return typeof email === "string" && email.trim() && typeof token === "string" && token.trim()
    ? { email: email.trim(), token: token.trim() }
    : null;
}

function fromEnvironment(env: NodeJS.ProcessEnv): Credentials | null {
  return fromFields(env.JIRA_EMAIL, env.JIRA_TOKEN);
}

async function readRecord(profileKey: string): Promise<CredentialRecord | null> {
  const bytes = await store(profileKey).get(RECORD);
  if (!bytes) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Partial<CredentialRecord>;
    const pair = parsed.version === 1 ? fromFields(parsed.email, parsed.token) : null;
    return pair ? { ...parsed, ...pair, version: 1, savedAt: String(parsed.savedAt ?? "") } : null;
  } catch {
    return null;
  }
}

async function writeRecord(profileKey: string, record: CredentialRecord): Promise<void> {
  await store(profileKey).set(RECORD, new TextEncoder().encode(JSON.stringify(record)));
}

/**
 * The profile's injected environment wins (headless and CI), then its private record. Never the Keychain or a legacy
 * file: those are reached only by an explicit import. Callers pass only their own profile's environment.
 */
export async function readCredentials(profileKey: string, env: NodeJS.ProcessEnv): Promise<Credentials | null> {
  const fromEnv = fromEnvironment(env);
  if (fromEnv) return fromEnv;
  const record = await readRecord(profileKey);
  return record ? { email: record.email, token: record.token } : null;
}

/** Writes the pair to the profile's private record, keeping its migration note. */
export function saveCredentials(profileKey: string, credentials: Credentials): Promise<void> {
  const pair = fromFields(credentials.email, credentials.token);
  if (!pair) return Promise.reject(new Error("A Jira credential needs an email and an API token."));
  return serialized(profileKey, async () => {
    const previous = await readRecord(profileKey).catch(() => null);
    await writeRecord(profileKey, {
      version: 1,
      ...pair,
      savedAt: new Date().toISOString(),
      ...(previous?.migration ? { migration: previous.migration } : {}),
    });
  });
}

/** Removes the private record. */
export function deleteCredentials(profileKey: string): Promise<void> {
  return serialized(profileKey, () => store(profileKey).remove(RECORD));
}

export type CredentialImport<T> =
  | { status: "imported"; credentials: Credentials; verified: T }
  | { status: "current"; credentials: Credentials }
  | { status: "missing" }
  | { status: "denied" };

/**
 * One-time import of a pre-file-store pair. A valid private record always wins, so a retry (or an import racing a
 * rotation) returns it unchanged. The legacy pair must pass `verify` (the read-only connection check) before it is
 * committed, and its old copy stays in place until `cleanupLegacyCredentials`.
 */
export async function importLegacyCredentials<T>(
  profileKey: string,
  source: LegacySource,
  verify: (credentials: Credentials) => Promise<T>,
  options: { keyStore?: LegacyKeyStore | null; env?: NodeJS.ProcessEnv } = {},
): Promise<CredentialImport<T>> {
  const existing = await readRecord(profileKey);
  if (existing) return { status: "current", credentials: { email: existing.email, token: existing.token } };
  const legacy = await readLegacyCredentials(profileKey, source, options.keyStore, options.env);
  if (legacy.status !== "found") return legacy;
  // The probe runs before the queue, so a slow Jira never holds up a rotation.
  const verified = await verify(legacy.credentials);
  return serialized(profileKey, async () => {
    const current = await readRecord(profileKey);
    if (current) return { status: "current" as const, credentials: { email: current.email, token: current.token } };
    await writeRecord(profileKey, {
      version: 1,
      ...legacy.credentials,
      savedAt: new Date().toISOString(),
      migration: { source, importedAt: new Date().toISOString() },
    });
    return { status: "imported" as const, credentials: legacy.credentials, verified };
  });
}

/** The record's migration note, for the settings page (no secret). */
export async function credentialMigration(profileKey: string): Promise<CredentialMigration | null> {
  return (await readRecord(profileKey).catch(() => null))?.migration ?? null;
}

/**
 * Separate, explicit cleanup after a successful import: deletes the legacy copy and notes the outcome. A delete the OS
 * refuses comes back as `kept`, never as an error, because the committed record is already the credential.
 */
export function cleanupLegacyCredentials(
  profileKey: string,
  options: { keyStore?: LegacyKeyStore | null; env?: NodeJS.ProcessEnv } = {},
): Promise<LegacyCleanup | { status: "nothing"; detail: string }> {
  return serialized(profileKey, async () => {
    const record = await readRecord(profileKey);
    if (!record?.migration) return { status: "nothing" as const, detail: "This profile has no imported credential to clean up." };
    if (record.migration.cleanup?.status === "removed") {
      return { status: "removed" as const, detail: "The old copy was already removed." };
    }
    const result = await removeLegacyCredentials(profileKey, record.migration.source, options.keyStore, options.env);
    await writeRecord(profileKey, {
      ...record,
      migration: { ...record.migration, cleanup: { status: result.status, at: new Date().toISOString() } },
    });
    return result;
  });
}
