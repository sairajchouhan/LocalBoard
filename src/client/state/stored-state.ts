/** Per-browser UI state kept in localStorage as JSON: display options, collapsed sections, drafts. Callers own the key
 *  (namespace and version included) so existing stored values keep working. */
import { useCallback, useEffect, useEffectEvent, useState } from "react";
import { set } from "./store";
import { readStored } from "@/client/lib/browser-storage";
import { subscribeSharedStorageKey, writeSharedStorageKey } from "./shared-preferences";

/** Stores `value`, or removes the key for `undefined`. A failed write says `failure` in the status bar when given. */
export function writeStored(key: string, value: unknown, failure?: string): boolean {
  try {
    if (value === undefined) localStorage.removeItem(key);
    else if (!writeSharedStorageKey(key, value)) localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    if (failure) set({ perf: failure });
    return false;
  }
}

/** Calls `fn` when another tab or the server user-state store changes `key`; returns the unsubscribe. */
export function onStoredChange(key: string, fn: () => void) {
  const unsubShared = subscribeSharedStorageKey(key, fn);
  if (typeof addEventListener !== "function") return unsubShared;
  const listener = (event: Event) => {
    if ((event as StorageEvent).key === key) fn();
  };
  addEventListener("storage", listener);
  return () => {
    unsubShared();
    removeEventListener("storage", listener);
  };
}

/** useState backed by `key`: reads it on mount, whenever `key` changes and whenever another tab writes it (Linear syncs
 *  these settings across clients), and writes every change. */
export function useStoredState<T>(
  key: string,
  parse: (raw: unknown) => T,
  fallback: T,
  failure?: string,
) {
  const [stored, setStored] = useState(() => ({ key, value: readStored(key, parse, fallback) }));
  // A new key (another issue, another account) reads its own value during render, not in an effect.
  const current = stored.key === key ? stored : { key, value: readStored(key, parse, fallback) };
  if (current !== stored) setStored(current);
  const reread = useEffectEvent(() => setStored({ key, value: readStored(key, parse, fallback) }));
  useEffect(() => onStoredChange(key, () => reread()), [key]);
  const setValue = useCallback((value: T) => {
    setStored({ key, value });
    writeStored(key, value, failure);
  }, [key, failure]);
  return [current.value, setValue] as const;
}
