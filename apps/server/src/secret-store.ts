// Adapted from pingdotgg/t3code@2306a1f2 apps/server/src/auth/ServerSecretStore.ts
import { randomUUID } from "node:crypto";
import { chmod, mkdir, open, readdir, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";

/** Reports name the resource and the failed step only; a cause's message can quote the path but never the bytes. */
export class SecretStoreError extends Error {
  constructor(
    readonly step: "secure" | "name" | "read" | "persist" | "verify" | "remove",
    resource: string,
    options?: { cause?: unknown },
  ) {
    super(`${messages[step]} ${resource}${permission(options?.cause)}.`, options);
    this.name = "SecretStoreError";
  }
}

const messages = {
  secure: "Failed to secure",
  name: "Refused",
  read: "Failed to read",
  persist: "Failed to persist",
  verify: "Failed to verify",
  remove: "Failed to remove",
} as const;

function permission(cause: unknown): string {
  const code = (cause as NodeJS.ErrnoException | undefined)?.code;
  return code === "EACCES" || code === "EPERM" ? " (permission denied)" : "";
}

export type SecretStoreHooks = {
  /** Test seam: runs after the temp file is written and synced, before it replaces the secret. */
  beforeRename?: (tempPath: string) => Promise<void> | void;
};

export type SecretStore = {
  readonly directory: string;
  get(name: string): Promise<Uint8Array | null>;
  set(name: string, value: Uint8Array): Promise<void>;
  remove(name: string): Promise<void>;
};

/** Bytes under `<directory>/<name>.json`: a `0700` directory, `0600` files, and replacement by an atomic rename. */
export function createSecretStore(directory: string, hooks: SecretStoreHooks = {}): SecretStore {
  let secured: Promise<void> | undefined;
  const secure = () => secured ??= (async () => {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await chmod(directory, 0o700);
  })().catch((cause: unknown) => {
    secured = undefined;
    throw new SecretStoreError("secure", "the secrets directory", { cause });
  });

  // Some names carry text from outside the server; one with a separator would leave the directory.
  const resolveSecretPath = (name: string) => {
    if (!name || /[/\\\0]/.test(name) || name.startsWith(".")) throw new SecretStoreError("name", `secret ${JSON.stringify(name)}`);
    return join(directory, `${name}.json`);
  };

  const get = async (name: string) => {
    const secretPath = resolveSecretPath(name);
    try {
      return Uint8Array.from(await readFile(secretPath));
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw new SecretStoreError("read", `secret ${name}`, { cause });
    }
  };

  // A write killed before its rename leaves a temp file that still holds a secret; the next write of that name sweeps it.
  const sweep = async (name: string, keep: string) => {
    const entries = await readdir(directory).catch(() => [] as string[]);
    await Promise.all(entries
      .filter((entry) => entry.startsWith(`${name}.json.`) && entry.endsWith(".tmp") && join(directory, entry) !== keep)
      .map((entry) => rm(join(directory, entry), { force: true }).catch(() => {})));
  };

  const set = async (name: string, value: Uint8Array) => {
    const secretPath = resolveSecretPath(name);
    await secure();
    const tempPath = `${secretPath}.${randomUUID()}.tmp`;
    try {
      const file = await open(tempPath, "wx", 0o600);
      try {
        await file.writeFile(value);
        await file.sync();
      } finally {
        await file.close();
      }
      await chmod(tempPath, 0o600);
      await hooks.beforeRename?.(tempPath);
      await rename(tempPath, secretPath);
      await chmod(secretPath, 0o600);
      await syncDirectory(directory);
    } catch (cause) {
      await rm(tempPath, { force: true }).catch(() => {});
      throw new SecretStoreError("persist", `secret ${name}`, { cause });
    }
    const reread = await get(name);
    if (!reread || Buffer.compare(Buffer.from(reread), Buffer.from(value)) !== 0) {
      throw new SecretStoreError("verify", `secret ${name}`);
    }
    await sweep(name, tempPath);
  };

  const remove = async (name: string) => {
    const secretPath = resolveSecretPath(name);
    try {
      await rm(secretPath);
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === "ENOENT") return;
      throw new SecretStoreError("remove", `secret ${name}`, { cause });
    }
  };

  return { directory, get, set, remove };
}

/** The rename is durable only once its directory entry is; some filesystems refuse to fsync a directory. */
async function syncDirectory(directory: string): Promise<void> {
  const handle = await open(directory, "r").catch(() => null);
  if (!handle) return;
  try {
    await handle.sync().catch(() => {});
  } finally {
    await handle.close();
  }
}
