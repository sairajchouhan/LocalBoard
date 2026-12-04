import { fetchApi, profileKey } from "@/client/lib/profile";
/**
 * React Query hooks & local caches for rich Inbox notification context.
 * Fetches /api/inbox/context on demand when a notification is selected (and optionally
 * warms Confluence rows in the background so left-list subtitles & no-op suppression upgrade live).
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { QueryObserver } from "@tanstack/query-core";
import { readSessionStored } from "@/client/lib/browser-storage";
import { queryClient } from "@/client/state/store";
import type { InboxContext, JiraContext } from "@/shared/inbox-context";
import { summarizeJiraGroup } from "@/shared/inbox-jira-context";
import { notificationSource, type InboxItem, type InboxNote } from "@/shared/inbox-model";

const COMMENT_CACHE_KEY = profileKey("localboard:inbox-comment-prev:v1");

/** Remembers previous comment previews seen in this browser so "updated the comment" can show an inline word diff. */
const prevCommentBodies = new Map<string, string>();
let loadedCommentCache = false;

function ensureCommentCache() {
  if (loadedCommentCache || typeof sessionStorage === "undefined") return;
  loadedCommentCache = true;
  const raw = readSessionStored<Record<string, string>>(
    COMMENT_CACHE_KEY,
    (v) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, string>) : {}),
    {},
  );
  for (const [k, v] of Object.entries(raw)) if (typeof v === "string") prevCommentBodies.set(k, v);
}

export function rememberCommentBody(key: string, commentId: string, body: string) {
  if (!key || !commentId || !body) return;
  ensureCommentCache();
  const id = `${key}:${commentId}`;
  const existing = prevCommentBodies.get(id);
  if (existing === body) return;
  if (!existing) {
    prevCommentBodies.set(id, body);
    try {
      const obj: Record<string, string> = {};
      for (const [k, v] of [...prevCommentBodies.entries()].slice(-120)) obj[k] = v;
      sessionStorage.setItem(COMMENT_CACHE_KEY, JSON.stringify(obj));
    } catch {}
  }
}

export function previousCommentBodyOf(key: string, commentId: string, currentBody: string): string | undefined {
  if (!key || !commentId) return undefined;
  ensureCommentCache();
  const prev = prevCommentBodies.get(`${key}:${commentId}`);
  return prev && prev !== currentBody ? prev : undefined;
}

/** The notification context the row already carries, before `/api/inbox/context` answers. Its notes hold the status move,
 *  the mention and the comment, so the pane's summary can paint with the issue; the request only fills in what the mirror
 *  adds (pull requests, field diffs, the live status). */
export function rowJiraContext(item: InboxItem): JiraContext {
  const prevBody =
    item.key && item.commentId && /updated the comment/i.test(item.message)
      ? previousCommentBodyOf(item.key, item.commentId, item.preview)
      : undefined;
  return summarizeJiraGroup({
    item,
    notes: item.group?.notes ?? [],
    history: [],
    ...(prevBody ? { previousCommentBody: prevBody } : {}),
  });
}

const contextKey = (item: Pick<InboxItem, "id" | "head">, noteCount: number) =>
  ["inbox-context", item.id, item.head, noteCount] as const;

async function fetchInboxContext(
  item: InboxItem,
  notes: readonly InboxNote[],
  signal?: AbortSignal,
): Promise<InboxContext | null> {
  const prevBody =
    item.key && item.commentId && /updated the comment/i.test(item.message)
      ? previousCommentBodyOf(item.key, item.commentId, item.preview)
      : undefined;
  const res = await fetchApi("/api/inbox/context", {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ item, notes, ...(prevBody ? { previousCommentBody: prevBody } : {}) }),
  });
  if (res.status === 404 || res.status === 204) return null;
  if (!res.ok) throw new Error("Could not load notification context.");
  return (await res.json()) as InboxContext;
}

/** Subscribes to rich server-computed context for a selected notification (Confluence or Jira). */
export function useInboxContext(item: InboxItem | undefined, notes?: readonly InboxNote[]) {
  const effectiveNotes = useMemo(() => (notes?.length ? notes : (item?.group?.notes ?? [])), [notes, item?.group?.notes]);
  const enabled = !!item && (notificationSource(item) === "Confluence" || !!item.key);
  const [observer] = useState(
    () =>
      new QueryObserver<InboxContext | null, Error>(queryClient, {
        queryKey: item ? contextKey(item, effectiveNotes.length) : ["inbox-context", "none"],
        queryFn: ({ signal }) => (item ? fetchInboxContext(item, effectiveNotes, signal) : Promise.resolve(null)),
        enabled,
        staleTime: 60_000,
        retry: false,
      }),
  );
  useEffect(() => {
    observer.setOptions({
      queryKey: item ? contextKey(item, effectiveNotes.length) : ["inbox-context", "none"],
      queryFn: ({ signal }) => (item ? fetchInboxContext(item, effectiveNotes, signal) : Promise.resolve(null)),
      enabled,
      staleTime: 60_000,
      retry: false,
    });
  }, [observer, item, effectiveNotes, enabled]);

  const current = () => observer.getCurrentResult();
  return useSyncExternalStore(
    useCallback((listener) => observer.subscribe(listener), [observer]),
    current,
    current,
  );
}
