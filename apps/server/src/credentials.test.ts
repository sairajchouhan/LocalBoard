import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  credentialProfileKey,
  credentialsLocation,
  deleteCredentials,
  readCredentials,
  saveCredentials,
} from "./credentials";

const previous = {
  JIRA_EMAIL: process.env.JIRA_EMAIL,
  JIRA_TOKEN: process.env.JIRA_TOKEN,
  LOCALBOARD_CREDENTIAL_STORE: process.env.LOCALBOARD_CREDENTIAL_STORE,
  LOCALBOARD_KEYCHAIN_SERVICE: process.env.LOCALBOARD_KEYCHAIN_SERVICE,
};

beforeEach(() => {
  delete process.env.JIRA_EMAIL;
  delete process.env.JIRA_TOKEN;
  delete process.env.LOCALBOARD_CREDENTIAL_STORE;
  delete process.env.LOCALBOARD_KEYCHAIN_SERVICE;
});

afterEach(() => {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function tempProfile() {
  const dir = mkdtempSync(join(tmpdir(), "localboard-credentials-"));
  return { dir, key: credentialProfileKey(dir), clean: () => rmSync(dir, { recursive: true, force: true }) };
}

describe("credential store", () => {
  test("round-trips through the file store with owner-only permissions", async () => {
    process.env.LOCALBOARD_CREDENTIAL_STORE = "file";
    const profile = tempProfile();
    try {
      expect(await readCredentials(profile.key, {})).toBeNull();
      await saveCredentials(profile.key, { email: "alex@team.com", token: "file-secret" });
      expect(await readCredentials(profile.key, {})).toEqual({ email: "alex@team.com", token: "file-secret" });
      expect(credentialsLocation(profile.key)).toBe(join(profile.key, "credentials.env"));
      expect((await import("node:fs")).statSync(join(profile.key, "credentials.env")).mode & 0o777).toBe(0o600);

      await deleteCredentials(profile.key);
      expect(await readCredentials(profile.key, {})).toBeNull();
    } finally {
      profile.clean();
    }
  });

  test("the environment wins over a saved pair", async () => {
    process.env.LOCALBOARD_CREDENTIAL_STORE = "file";
    const profile = tempProfile();
    try {
      await saveCredentials(profile.key, { email: "saved@team.com", token: "saved-secret" });
      process.env.JIRA_EMAIL = "env@team.com";
      process.env.JIRA_TOKEN = "env-secret";
      expect(await readCredentials(profile.key, process.env)).toEqual({ email: "env@team.com", token: "env-secret" });
    } finally {
      profile.clean();
    }
  });

  test.skipIf(process.platform !== "darwin")(
    "round-trips through a test Keychain service and deletes its item",
    async () => {
      const service = `Localboard-test-${crypto.randomUUID()}`;
      process.env.LOCALBOARD_KEYCHAIN_SERVICE = service;
      const profile = tempProfile();
      try {
        await saveCredentials(profile.key, { email: "alex@team.com", token: "keychain-secret" });
        expect(existsSync(join(profile.key, "credentials.env"))).toBe(false);
        expect(await readCredentials(profile.key, {})).toEqual({ email: "alex@team.com", token: "keychain-secret" });
        expect(credentialsLocation(profile.key)).toBe(`macOS Keychain (${service})`);

        await deleteCredentials(profile.key);
        expect(await readCredentials(profile.key, {})).toBeNull();
      } finally {
        await Bun.secrets.delete({ service, name: profile.key }).catch(() => {});
        profile.clean();
      }
    },
  );

  test.skipIf(process.platform !== "darwin")(
    "a Keychain miss falls back to the profile's credentials.env",
    async () => {
      const service = `Localboard-test-${crypto.randomUUID()}`;
      process.env.LOCALBOARD_KEYCHAIN_SERVICE = service;
      const profile = tempProfile();
      try {
        writeFileSync(
          join(profile.key, "credentials.env"),
          'JIRA_EMAIL="legacy@team.com"\nJIRA_TOKEN="legacy-secret"\n',
          { mode: 0o600 },
        );
        expect(await Bun.secrets.get({ service, name: profile.key }).catch(() => null)).toBeNull();
        expect(await readCredentials(profile.key, {})).toEqual({
          email: "legacy@team.com",
          token: "legacy-secret",
        });
        expect(existsSync(join(profile.key, "credentials.env"))).toBe(true);
      } finally {
        await Bun.secrets.delete({ service, name: profile.key }).catch(() => {});
        profile.clean();
      }
    },
  );
});
