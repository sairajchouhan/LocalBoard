import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { parseEnvText } from "./cli/env";

/**
 * The pre-file-store places a profile's Jira pair lived: the macOS Keychain (Bun.secrets) and a plain `credentials.env`.
 * Only an explicit import or cleanup reaches this module; a routine launch never does, so it never prompts.
 */
export type LegacyPair = { email: string; token: string };
export type LegacySource = "keychain" | "file";
export type KeychainEntry = { service: string; name: string };

/** The one gate to the Keychain. `Bun.secrets` appears nowhere else (credentials.test.ts checks). */
export type LegacyKeyStore = {
  get(entry: KeychainEntry): Promise<string | null>;
  delete(entry: KeychainEntry): Promise<boolean>;
};

const DEFAULT_SERVICE = "LocalBoard";
const LEGACY_SERVICE = "Localboard";
const FILES = ["credentials.env", ".env"] as const;

/**
 * Test seam: `LOCALBOARD_TEST_LEGACY_KEYSTORE=<json file>` swaps the Keychain for a fake store that appends each call
 * (operation, service, account; never a value) to `<file>.calls.jsonl`. A release build compiles it out.
 */
const TEST_STORE_ENV = "LOCALBOARD_TEST_LEGACY_KEYSTORE";
const testSeamAllowed = process.env.LOCALBOARD_BUILD_FLAVOR !== "release";

type FakeStoreFile = { items?: Array<KeychainEntry & { value: string }>; deny?: boolean; denyDelete?: boolean };

export function fakeKeyStore(path: string): LegacyKeyStore {
  const load = (): FakeStoreFile => existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) as FakeStoreFile : {};
  const record = (op: "get" | "delete", entry: KeychainEntry) =>
    appendFileSync(`${path}.calls.jsonl`, JSON.stringify({ op, service: entry.service, name: entry.name, pid: process.pid }) + "\n");
  const same = (a: KeychainEntry, b: KeychainEntry) => a.service === b.service && a.name === b.name;
  return {
    async get(entry) {
      record("get", entry);
      const store = load();
      if (store.deny) throw new Error("User interaction is not allowed.");
      return store.items?.find((item) => same(item, entry))?.value ?? null;
    },
    async delete(entry) {
      record("delete", entry);
      const store = load();
      if (store.deny || store.denyDelete) throw new Error("User interaction is not allowed.");
      const items = store.items ?? [];
      const kept = items.filter((item) => !same(item, entry));
      await Bun.write(path, JSON.stringify({ ...store, items: kept }, null, 2));
      return kept.length !== items.length;
    },
  };
}

const bunKeychain: LegacyKeyStore = {
  get: (entry) => Bun.secrets.get(entry),
  delete: (entry) => Bun.secrets.delete(entry),
};

/** The store an import or cleanup uses: the fake when the test seam is set (and allowed), else the macOS Keychain. */
export function legacyKeyStore(env: NodeJS.ProcessEnv = process.env): LegacyKeyStore | null {
  const fake = env[TEST_STORE_ENV]?.trim();
  if (fake && testSeamAllowed) return fakeKeyStore(fake);
  if (process.platform !== "darwin" || typeof Bun === "undefined" || typeof Bun.secrets?.get !== "function") return null;
  return bunKeychain;
}

/** For `localboard status`: which store an explicit import would read, named without touching it. */
export function legacyKeyStoreLabel(env: NodeJS.ProcessEnv = process.env): string {
  if (env[TEST_STORE_ENV]?.trim() && testSeamAllowed) return "test fake store (LOCALBOARD_TEST_LEGACY_KEYSTORE)";
  return process.platform === "darwin" ? "macOS Keychain, only when you choose Import in setup" : "none";
}

/** Whether setup may offer a Keychain import; decided without touching the Keychain. */
export function keychainImportAvailable(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env[TEST_STORE_ENV]?.trim() && testSeamAllowed) || process.platform === "darwin";
}

/** The account (and old casings) the earlier builds used for this profile, in the order they wrote them. */
export function keychainEntries(profileKey: string, env: NodeJS.ProcessEnv = process.env): KeychainEntry[] {
  const active = env.LOCALBOARD_KEYCHAIN_SERVICE?.trim() || DEFAULT_SERVICE;
  const entries: KeychainEntry[] = [{ service: active, name: profileKey }];
  if (active !== DEFAULT_SERVICE) return entries;
  const legacyKey = profileKey.replace(/\/LocalBoard(\/|$)/, "/Localboard$1");
  entries.push({ service: LEGACY_SERVICE, name: profileKey });
  if (legacyKey !== profileKey) {
    entries.push({ service: LEGACY_SERVICE, name: legacyKey }, { service: DEFAULT_SERVICE, name: legacyKey });
  }
  return entries;
}

function pair(email: unknown, token: unknown): LegacyPair | null {
  return typeof email === "string" && email.trim() && typeof token === "string" && token.trim()
    ? { email: email.trim(), token: token.trim() }
    : null;
}

function decode(value: string): LegacyPair | null {
  try {
    const parsed = JSON.parse(value) as { email?: unknown; token?: unknown };
    return pair(parsed.email, parsed.token);
  } catch {
    return null;
  }
}

export type LegacyRead =
  | { status: "found"; credentials: LegacyPair; from: string }
  | { status: "missing" }
  | { status: "denied" };

/** Reads the first saved pair. A denied or failing read is reported as such, so setup stays open for a pasted token. */
export async function readLegacyCredentials(
  profileKey: string,
  source: LegacySource,
  store: LegacyKeyStore | null = legacyKeyStore(),
  env: NodeJS.ProcessEnv = process.env,
): Promise<LegacyRead> {
  if (source === "file") {
    for (const name of FILES) {
      let text: string;
      try {
        text = await readFile(join(profileKey, name), "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
        return { status: "denied" };
      }
      const values = parseEnvText(text);
      const found = pair(values.JIRA_EMAIL, values.JIRA_TOKEN);
      if (found) return { status: "found", credentials: found, from: name };
    }
    return { status: "missing" };
  }
  if (!store) return { status: "missing" };
  let denied = false;
  for (const entry of keychainEntries(profileKey, env)) {
    const value = await store.get(entry).catch(() => {
      denied = true;
      return null;
    });
    const found = value ? decode(value) : null;
    if (found) return { status: "found", credentials: found, from: entry.service };
  }
  return denied ? { status: "denied" } : { status: "missing" };
}

/** Whether a plain legacy file sits in the profile folder (existence only; nothing is read). */
export function legacyFilePresent(profileKey: string): boolean {
  return FILES.some((name) => existsSync(join(profileKey, name)));
}

export type LegacyCleanup = { status: "removed" | "kept"; detail: string };

/**
 * Deletes the imported legacy copy. Only `credentials.env` is LocalBoard's own file; a `.env` is left for its owner.
 * A delete that fails is a result to show, never an error: the private record already holds the credential.
 */
export async function removeLegacyCredentials(
  profileKey: string,
  source: LegacySource,
  store: LegacyKeyStore | null = legacyKeyStore(),
  env: NodeJS.ProcessEnv = process.env,
): Promise<LegacyCleanup> {
  if (source === "file") {
    try {
      await rm(join(profileKey, "credentials.env"), { force: true });
    } catch {
      return { status: "kept", detail: "The old credentials.env could not be removed (permission denied)." };
    }
    return existsSync(join(profileKey, ".env"))
      ? { status: "kept", detail: "Removed credentials.env. The profile's .env is yours; remove its Jira lines by hand." }
      : { status: "removed", detail: "Removed the old credentials.env." };
  }
  if (!store) return { status: "kept", detail: "The Keychain is not available here." };
  let failed = 0;
  for (const entry of keychainEntries(profileKey, env)) {
    await store.delete(entry).catch(() => {
      failed += 1;
      return false;
    });
  }
  return failed
    ? { status: "kept", detail: "The Keychain did not allow LocalBoard to remove the old item. Remove it in Keychain Access if you like." }
    : { status: "removed", detail: "Removed the old Keychain item." };
}
