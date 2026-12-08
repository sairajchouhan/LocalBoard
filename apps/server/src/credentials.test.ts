import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  cleanupLegacyCredentials,
  credentialMigration,
  credentialProfileKey,
  credentialsLocation,
  deleteCredentials,
  importLegacyCredentials,
  readCredentials,
  saveCredentials,
  setCredentialStoreHooks,
} from "./credentials";
import { fakeKeyStore, keychainEntries, legacyKeyStore } from "./legacy-credentials";
import { createSecretStore } from "./secret-store";

// The real Keychain is never reached from tests: every Bun.secrets call fails the test instead of prompting.
const keychainCalls: string[] = [];
const spies = [
  spyOn(Bun.secrets, "get").mockImplementation((() => {
    keychainCalls.push("get");
    throw new Error("test touched the real Keychain");
  }) as never),
  spyOn(Bun.secrets, "set").mockImplementation((() => {
    keychainCalls.push("set");
    throw new Error("test touched the real Keychain");
  }) as never),
  spyOn(Bun.secrets, "delete").mockImplementation((() => {
    keychainCalls.push("delete");
    throw new Error("test touched the real Keychain");
  }) as never),
];
const savedEnv = { JIRA_EMAIL: process.env.JIRA_EMAIL, JIRA_TOKEN: process.env.JIRA_TOKEN };
beforeAll(() => {
  delete process.env.JIRA_EMAIL;
  delete process.env.JIRA_TOKEN;
});
afterAll(() => {
  for (const spy of spies) spy.mockRestore();
  for (const [key, value] of Object.entries(savedEnv)) if (value !== undefined) process.env[key] = value;
});
afterEach(() => {
  setCredentialStoreHooks({});
  expect(keychainCalls).toEqual([]);
});

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});
function tempDir(prefix = "localboard-credentials-") {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}
const profile = () => credentialProfileKey(tempDir());
const mode = (path: string) => statSync(path).mode & 0o777;

function legacyStore(items: Array<{ service: string; name: string; value: string }>, extra: object = {}) {
  const path = join(tempDir("localboard-fake-keychain-"), "store.json");
  writeFileSync(path, JSON.stringify({ items, ...extra }));
  const calls = () => existsSync(`${path}.calls.jsonl`)
    ? readFileSync(`${path}.calls.jsonl`, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { op: string; service: string; name: string })
    : [];
  const set = (next: object) => writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), ...next }));
  return { path, store: fakeKeyStore(path), calls, set, items: () => (JSON.parse(readFileSync(path, "utf8")) as { items: unknown[] }).items };
}
const legacyValue = (email: string, token: string) => JSON.stringify({ email, token });
const verified = async (pair: { email: string; token: string }) => ({ account: pair.email });

describe("private credential record", () => {
  test("round-trips as a versioned record in a 0700 directory with a 0600 file", async () => {
    const key = profile();
    expect(await readCredentials(key, {})).toBeNull();
    await saveCredentials(key, { email: "alex@team.example", token: "record-secret" });
    expect(await readCredentials(key, {})).toEqual({ email: "alex@team.example", token: "record-secret" });
    expect(credentialsLocation(key)).toBe(join(key, "secrets", "jira-credential.bin"));
    expect(mode(join(key, "secrets"))).toBe(0o700);
    expect(mode(credentialsLocation(key))).toBe(0o600);
    expect(JSON.parse(readFileSync(credentialsLocation(key), "utf8"))).toMatchObject({ version: 1, email: "alex@team.example" });
    expect(readdirSync(join(key, "secrets"))).toEqual(["jira-credential.bin"]);

    await deleteCredentials(key);
    expect(await readCredentials(key, {})).toBeNull();
  });

  test("the profile's injected environment wins over its record", async () => {
    const key = profile();
    await saveCredentials(key, { email: "saved@team.example", token: "saved-secret" });
    expect(await readCredentials(key, { JIRA_EMAIL: "env@team.example", JIRA_TOKEN: "env-secret" }))
      .toEqual({ email: "env@team.example", token: "env-secret" });
    // Half an environment pair is not a credential; the record still serves.
    expect(await readCredentials(key, { JIRA_TOKEN: "env-only" })).toEqual({ email: "saved@team.example", token: "saved-secret" });
  });

  test("profiles are isolated", async () => {
    const root = tempDir();
    const work = credentialProfileKey(root);
    const personal = credentialProfileKey(join(root, "profiles", "personal"));
    await saveCredentials(work, { email: "work@team.example", token: "work-secret" });
    expect(await readCredentials(personal, {})).toBeNull();
    await saveCredentials(personal, { email: "me@home.example", token: "personal-secret" });
    expect(await readCredentials(work, {})).toEqual({ email: "work@team.example", token: "work-secret" });
    expect(await readCredentials(personal, {})).toEqual({ email: "me@home.example", token: "personal-secret" });
  });

  test("a routine read never reaches the Keychain or a legacy file", async () => {
    const key = profile();
    writeFileSync(join(key, "credentials.env"), 'JIRA_EMAIL="legacy@team.example"\nJIRA_TOKEN="legacy-secret"\n', { mode: 0o600 });
    expect(await readCredentials(key, {})).toBeNull();
    await saveCredentials(key, { email: "a@team.example", token: "a" });
    expect(await readCredentials(key, {})).toEqual({ email: "a@team.example", token: "a" });
    // afterEach asserts the Bun.secrets spies saw nothing.
  });

  test("concurrent rotations are serialized and leave one whole record", async () => {
    const key = profile();
    await Promise.all(Array.from({ length: 20 }, (_, index) => saveCredentials(key, { email: "a@team.example", token: `token-${index}` })));
    expect(await readCredentials(key, {})).toEqual({ email: "a@team.example", token: "token-19" });
    expect(readdirSync(join(key, "secrets"))).toEqual(["jira-credential.bin"]);
  });

  test("an interrupted write before its rename leaves the previous credential usable", async () => {
    const key = profile();
    await saveCredentials(key, { email: "a@team.example", token: "previous" });
    setCredentialStoreHooks({ beforeRename: () => { throw new Error("interrupted"); } });
    await expect(saveCredentials(key, { email: "a@team.example", token: "next" })).rejects.toThrow("Failed to persist secret jira-credential");
    expect(await readCredentials(key, {})).toEqual({ email: "a@team.example", token: "previous" });
    expect(readdirSync(join(key, "secrets"))).toEqual(["jira-credential.bin"]);
    setCredentialStoreHooks({});
    await saveCredentials(key, { email: "a@team.example", token: "next" });
    expect(await readCredentials(key, {})).toEqual({ email: "a@team.example", token: "next" });
  });

  test("a process killed between temp write and rename leaves the previous credential, and the next write sweeps the temp", async () => {
    const key = profile();
    await saveCredentials(key, { email: "a@team.example", token: "previous" });
    const marker = join(tempDir(), "paused");
    const script = `
      import { saveCredentials, setCredentialStoreHooks } from ${JSON.stringify(resolve(import.meta.dir, "credentials.ts"))};
      setCredentialStoreHooks({ beforeRename: async () => { await Bun.write(${JSON.stringify(marker)}, "1"); await new Promise(() => {}); } });
      await saveCredentials(${JSON.stringify(key)}, { email: "a@team.example", token: "never-committed" });
    `;
    const child = Bun.spawn([process.execPath, "--no-env-file", "-e", script], { stdout: "ignore", stderr: "ignore", env: { PATH: process.env.PATH } });
    for (let i = 0; i < 200 && !existsSync(marker); i++) await Bun.sleep(25);
    expect(existsSync(marker)).toBe(true);
    child.kill("SIGKILL");
    await child.exited;
    expect(await readCredentials(key, {})).toEqual({ email: "a@team.example", token: "previous" });
    expect(readdirSync(join(key, "secrets")).filter((name) => name.endsWith(".tmp"))).toHaveLength(1);
    await saveCredentials(key, { email: "a@team.example", token: "after-crash" });
    expect(await readCredentials(key, {})).toEqual({ email: "a@team.example", token: "after-crash" });
    expect(readdirSync(join(key, "secrets"))).toEqual(["jira-credential.bin"]);
  });

  test("a secret name cannot leave its directory", async () => {
    const store = createSecretStore(tempDir());
    await expect(store.set("../escape", new Uint8Array([1]))).rejects.toThrow("Refused");
    await expect(store.get("a/b")).rejects.toThrow("Refused");
  });
});

describe("explicit legacy import", () => {
  test("imports a verified Keychain pair, keeps the legacy item, and a retry never reads the Keychain again", async () => {
    const key = profile();
    const legacy = legacyStore([{ service: "LocalBoard", name: key, value: legacyValue("kc@team.example", "kc-secret") }]);
    const seen: string[] = [];
    const result = await importLegacyCredentials(key, "keychain", async (pair) => {
      seen.push(pair.token);
      return verified(pair);
    }, { keyStore: legacy.store, env: {} });
    expect(result).toEqual({ status: "imported", credentials: { email: "kc@team.example", token: "kc-secret" }, verified: { account: "kc@team.example" } });
    expect(seen).toEqual(["kc-secret"]);
    expect(await readCredentials(key, {})).toEqual({ email: "kc@team.example", token: "kc-secret" });
    expect(legacy.items()).toHaveLength(1);
    expect(await credentialMigration(key)).toMatchObject({ source: "keychain" });

    const before = legacy.calls().length;
    const retry = await importLegacyCredentials(key, "keychain", () => { throw new Error("must not verify again"); }, { keyStore: legacy.store, env: {} });
    expect(retry).toEqual({ status: "current", credentials: { email: "kc@team.example", token: "kc-secret" } });
    expect(legacy.calls()).toHaveLength(before);
  });

  test("a retry after a rotation never reverts it", async () => {
    const key = profile();
    const legacy = legacyStore([{ service: "LocalBoard", name: key, value: legacyValue("kc@team.example", "old-secret") }]);
    await importLegacyCredentials(key, "keychain", verified, { keyStore: legacy.store, env: {} });
    await saveCredentials(key, { email: "kc@team.example", token: "rotated-secret" });
    const retry = await importLegacyCredentials(key, "keychain", verified, { keyStore: legacy.store, env: {} });
    expect(retry.status).toBe("current");
    expect(await readCredentials(key, {})).toEqual({ email: "kc@team.example", token: "rotated-secret" });
    expect(await credentialMigration(key)).toMatchObject({ source: "keychain" });
  });

  test("an import racing a rotation keeps the rotation", async () => {
    const key = profile();
    const legacy = legacyStore([{ service: "LocalBoard", name: key, value: legacyValue("kc@team.example", "old-secret") }]);
    const result = await importLegacyCredentials(key, "keychain", async (pair) => {
      await saveCredentials(key, { email: pair.email, token: "pasted-meanwhile" });
      return verified(pair);
    }, { keyStore: legacy.store, env: {} });
    expect(result.status).toBe("current");
    expect(await readCredentials(key, {})).toEqual({ email: "kc@team.example", token: "pasted-meanwhile" });
  });

  test("finds the old service and account casings", async () => {
    const key = "/Users/example/Library/Application Support/LocalBoard/profiles/personal";
    expect(keychainEntries(key, {})).toEqual([
      { service: "LocalBoard", name: key },
      { service: "Localboard", name: key },
      { service: "Localboard", name: key.replace("/LocalBoard/", "/Localboard/") },
      { service: "LocalBoard", name: key.replace("/LocalBoard/", "/Localboard/") },
    ]);
    const root = profile();
    const legacy = legacyStore([{ service: "Localboard", name: root, value: legacyValue("old@team.example", "old-casing") }]);
    const result = await importLegacyCredentials(root, "keychain", verified, { keyStore: legacy.store, env: {} });
    expect(result).toMatchObject({ status: "imported", credentials: { token: "old-casing" } });
  });

  test("a denied Keychain read commits nothing and leaves setup open", async () => {
    const key = profile();
    const legacy = legacyStore([{ service: "LocalBoard", name: key, value: legacyValue("kc@team.example", "kc-secret") }], { deny: true });
    expect(await importLegacyCredentials(key, "keychain", verified, { keyStore: legacy.store, env: {} })).toEqual({ status: "denied" });
    expect(existsSync(join(key, "secrets"))).toBe(false);
    // The user pastes a fresh token instead.
    await saveCredentials(key, { email: "kc@team.example", token: "pasted" });
    expect(await readCredentials(key, {})).toEqual({ email: "kc@team.example", token: "pasted" });
  });

  test("a denied read after a previous credential leaves the previous one usable", async () => {
    const key = profile();
    await saveCredentials(key, { email: "a@team.example", token: "previous" });
    const legacy = legacyStore([], { deny: true });
    expect((await importLegacyCredentials(key, "keychain", verified, { keyStore: legacy.store, env: {} })).status).toBe("current");
    expect(legacy.calls()).toEqual([]);
    expect(await readCredentials(key, {})).toEqual({ email: "a@team.example", token: "previous" });
  });

  test("a pair Jira rejects is not committed", async () => {
    const key = profile();
    const legacy = legacyStore([{ service: "LocalBoard", name: key, value: legacyValue("kc@team.example", "expired") }]);
    await expect(importLegacyCredentials(key, "keychain", async () => { throw new Error("rejected (401)"); }, { keyStore: legacy.store, env: {} }))
      .rejects.toThrow("rejected (401)");
    expect(await readCredentials(key, {})).toBeNull();
  });

  test("a missing item reports missing", async () => {
    const key = profile();
    const legacy = legacyStore([]);
    expect(await importLegacyCredentials(key, "keychain", verified, { keyStore: legacy.store, env: {} })).toEqual({ status: "missing" });
  });

  test("cleanup is separate, only after an import, and a refused delete is a result", async () => {
    const key = profile();
    const legacy = legacyStore([
      { service: "LocalBoard", name: key, value: legacyValue("kc@team.example", "kc-secret") },
      { service: "Localboard", name: key, value: legacyValue("kc@team.example", "older") },
    ], { denyDelete: true });
    expect((await cleanupLegacyCredentials(key, { keyStore: legacy.store, env: {} })).status).toBe("nothing");
    await importLegacyCredentials(key, "keychain", verified, { keyStore: legacy.store, env: {} });

    const refused = await cleanupLegacyCredentials(key, { keyStore: legacy.store, env: {} });
    expect(refused.status).toBe("kept");
    expect(await readCredentials(key, {})).toEqual({ email: "kc@team.example", token: "kc-secret" });
    expect(await credentialMigration(key)).toMatchObject({ cleanup: { status: "kept" } });

    legacy.set({ denyDelete: false });
    expect((await cleanupLegacyCredentials(key, { keyStore: legacy.store, env: {} })).status).toBe("removed");
    expect(legacy.items()).toEqual([]);
    const deletes = legacy.calls().filter((call) => call.op === "delete").length;
    expect((await cleanupLegacyCredentials(key, { keyStore: legacy.store, env: {} })).status).toBe("removed");
    expect(legacy.calls().filter((call) => call.op === "delete")).toHaveLength(deletes);
    expect(await readCredentials(key, {})).toEqual({ email: "kc@team.example", token: "kc-secret" });
  });

  test("a plain credentials.env follows the same validated import and cleanup", async () => {
    const key = profile();
    writeFileSync(join(key, "credentials.env"), 'JIRA_EMAIL="file@team.example"\nJIRA_TOKEN="file-secret"\n', { mode: 0o600 });
    const result = await importLegacyCredentials(key, "file", verified, { keyStore: null, env: {} });
    expect(result).toMatchObject({ status: "imported", credentials: { token: "file-secret" } });
    expect(existsSync(join(key, "credentials.env"))).toBe(true);
    expect((await cleanupLegacyCredentials(key, { keyStore: null, env: {} })).status).toBe("removed");
    expect(existsSync(join(key, "credentials.env"))).toBe(false);
    expect(await readCredentials(key, {})).toEqual({ email: "file@team.example", token: "file-secret" });
  });

  test("the fake store is the only path when the test seam is set", () => {
    const legacy = legacyStore([]);
    expect(legacyKeyStore({ LOCALBOARD_TEST_LEGACY_KEYSTORE: legacy.path })).not.toBeNull();
  });
});

test("Bun.secrets appears only in legacy-credentials.ts", async () => {
  const glob = new Bun.Glob("**/*.{ts,tsx}");
  const offenders: string[] = [];
  for (const root of ["apps/server/src", "apps/desktop/src", "apps/web/src", "packages", "scripts"]) {
    const base = resolve(import.meta.dir, "../../..", root);
    for await (const file of glob.scan({ cwd: base })) {
      if (file.includes("node_modules") || file.endsWith(".test.ts")) continue;
      if ((await Bun.file(join(base, file)).text()).includes("Bun.secrets")) offenders.push(`${root}/${file}`);
    }
  }
  expect(offenders).toEqual(["apps/server/src/legacy-credentials.ts"]);
});
