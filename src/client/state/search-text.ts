import { useEffect, useSyncExternalStore } from "react";
import { deleteSearchText, searchTextSnapshot, setSearchText, type SearchText, type SearchTextLookup } from "@/shared/issue-search-text";

type Status = "idle" | "loading" | "ready" | "unavailable";
type SearchIndex = { status: Status; entries: SearchTextLookup };
const disabled: SearchIndex = { status: "idle", entries: new Map() };
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
let index: SearchIndex = disabled;
let pending: Promise<void> | undefined;
let boot = 0;
const superseded = new Set<string>();

function publish(next: Status) {
  index = { status: next, entries: searchTextSnapshot() };
  for (const listener of listeners) listener();
}

export function scheduleSearchText() {
  const current = ++boot;
  pending = undefined;
  superseded.clear();
  setSearchText([]);
  publish("idle");
  setTimeout(() => {
    if (boot === current) void loadSearchText().catch(() => {});
  }, 1_500);
}

function isSearchText(value: unknown): value is SearchText {
  return Array.isArray(value) && value.length === 2 && value.every((part) => typeof part === "string");
}

export function loadSearchText(): Promise<void> {
  if (index.status === "ready") return Promise.resolve();
  if (pending) return pending;
  const current = boot;
  const request = (async () => {
    const response = await fetch("/api/search-text");
    if (!response.ok) throw new Error("Could not load local search text");
    const data: unknown = await response.json();
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid local search text");
    const entries: [string, SearchText][] = [];
    for (const [key, value] of Object.entries(data)) {
      if (!isSearchText(value)) throw new Error("Invalid local search text");
      if (!superseded.has(key)) entries.push([key, value]);
    }
    if (boot !== current) return;
    setSearchText(entries);
    superseded.clear();
    publish("ready");
  })().catch((error: unknown) => {
    if (pending === request) publish("unavailable");
    throw error;
  }).finally(() => {
    if (pending === request) pending = undefined;
  });
  pending = request;
  publish("loading");
  return request;
}

/** A property poll carries the current text, including clears. An older boot-text response must never bring it back. */
export function forgetBootSearchText(keys: Iterable<string>) {
  for (const key of keys) {
    deleteSearchText(key);
    if (index.status !== "ready") superseded.add(key);
  }
}

const noSubscription = () => () => {};
export function useSearchText(enabled = true): SearchIndex {
  const current = useSyncExternalStore(enabled ? subscribe : noSubscription, () => enabled ? index : disabled);
  useEffect(() => {
    if (!enabled) return;
    const load = () => void loadSearchText().catch(() => {});
    load();
    window.addEventListener("online", load);
    return () => window.removeEventListener("online", load);
  }, [enabled]);
  return current;
}
