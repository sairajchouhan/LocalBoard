import { fetchApi } from "@/client/lib/profile";
import { decodeStored, readStorage } from "@/client/lib/browser-storage";
import { parseUserState, USER_STATE_KEYS, type UserStateKey } from "@/shared/user-state";

const storageKeys = (ns: string): Record<UserStateKey, string> => ({
  "board-display": `localboard:views:v1:${ns}`,
  "board-defaults": `localboard:defaults:v1:${ns}`,
  favorites: `localboard:favorites:v1:${ns}`,
  automations: `localboard:automations:v1:${ns}`,
  "home-view": `localboard:home-view:v1:${ns}`,
  "spaces-order": `localboard:sidebar-order:v1:${ns}:spaces`,
  "views-order": `localboard:sidebar-order:v1:${ns}:views`,
  "send-comment": `localboard:send-comment:v1:${ns}`,
});
const pendingKey = (ns: string, key: UserStateKey) => `localboard:user-state-pending:v1:${ns}:${key}`;
type Pending = { id: string; value: unknown };
const readPending = (raw: unknown): Pending | null =>
  raw && typeof raw === "object" && "id" in raw && typeof raw.id === "string" && "value" in raw
    ? { id: raw.id, value: raw.value }
    : null;
let account = "";
let refreshing: Promise<void> | undefined;
let again = false;
const imported = new Set<string>();
let changed: (keys: UserStateKey[]) => void = () => {};

export function scopeSharedPreferences(namespace: string) {
  account = namespace;
}

export function onSharedPreferencesChange(fn: typeof changed) {
  changed = fn;
}

export function queueSharedPreference(storageKey: string, value: unknown) {
  if (!account || typeof window === "undefined" || value === undefined) return;
  const keys = storageKeys(account);
  const key = USER_STATE_KEYS.find((candidate) => keys[candidate] === storageKey);
  if (!key || readStorage(storageKey) === JSON.stringify(value)) return;
  try {
    localStorage.setItem(pendingKey(account, key), JSON.stringify({ id: crypto.randomUUID(), value }));
    void refreshSharedPreferences();
  } catch {
    // Keep the existing per-browser fallback if the storage journal is unavailable.
  }
}

export function refreshSharedPreferences(): Promise<void> {
  if (!account || typeof window === "undefined") return Promise.resolve();
  if (refreshing) {
    again = true;
    return refreshing;
  }
  const ns = account;
  const run = async () => {
    const keys = storageKeys(ns);
    const journal = USER_STATE_KEYS.flatMap((key) => {
      const raw = readStorage(pendingKey(ns, key));
      const pending = decodeStored(raw, readPending, null);
      return pending ? [{ key, raw, pending }] : [];
    });
    const initial = Object.fromEntries(USER_STATE_KEYS.flatMap((key) => {
      const raw = readStorage(keys[key]);
      return decodeStored<[UserStateKey, unknown][]>(raw, (value) => [[key, value]], []);
    }));
    const write = journal.length > 0 || !imported.has(ns);
    const response = await fetchApi("/api/user-state", write ? {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ initial, edits: Object.fromEntries(journal.map(({ key, pending }) => [key, pending])) }),
      signal: AbortSignal.timeout(2500),
    } : { signal: AbortSignal.timeout(2500) });
    if (!response.ok || !response.headers.get("content-type")?.includes("application/json") || account !== ns) return;
    const body: unknown = await response.json();
    if (account !== ns) return;
    const state = parseUserState(body);
    imported.add(ns);
    for (const { key, raw } of journal)
      if (readStorage(pendingKey(ns, key)) === raw) localStorage.removeItem(pendingKey(ns, key));
    const applied: UserStateKey[] = [];
    for (const key of USER_STATE_KEYS) {
      if (!Object.hasOwn(state, key) || readStorage(pendingKey(ns, key)) !== null) continue;
      const oldValue = readStorage(keys[key]);
      const newValue = JSON.stringify(state[key]);
      if (oldValue === newValue) continue;
      localStorage.setItem(keys[key], newValue);
      window.dispatchEvent(new StorageEvent("storage", { key: keys[key], oldValue, newValue }));
      applied.push(key);
    }
    if (applied.length) changed(applied);
  };
  refreshing = (navigator.locks ? navigator.locks.request(`localboard:user-state:${ns}`, run) : run()).catch(() => {}).finally(() => {
    refreshing = undefined;
    if (again) {
      again = false;
      void refreshSharedPreferences();
    }
  });
  return refreshing;
}
