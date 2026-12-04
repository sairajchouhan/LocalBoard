import { appPath, fetchApi } from "@/client/lib/profile";
/** Desktop notifications for new inbox rows (Linear's Push notifications › Desktop), through the browser's Notification API.
 *  The server already polls Jira's bell and tells open tabs to refetch the feed; each fetch's new rows are pushed here. */
import { useEffect } from "react";
import { commentAnchor, notificationSource, type InboxItem } from "@/shared/inbox-model";
import { newPushes, noteIds, pushCategoryOn, pushContent, type Push } from "@/shared/inbox-push";
import { ME, get, issueBoardId, useStore } from "@/client/state/store";
import { showNotification } from "@/client/state/app-notifications";
import { readStored } from "@/client/lib/browser-storage";
import { navigate, showAnchorSoon } from "@/client/features/navigation/app-navigation";
import { inbox, itemsOf, selectRow, useFeed } from "./inbox";

export type PushPermission = NotificationPermission | "unsupported";
export const pushPermission = (): PushPermission =>
  typeof Notification === "undefined" ? "unsupported" : Notification.permission;

let swRegistration: Promise<ServiceWorkerRegistration | null> | undefined;
let swMessageBound = false;

/** Registers Localboard's notification-only Service Worker (`/sw.js`) so Chrome uses persistent worker notifications. */
async function ensureNotificationWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
  if (!swMessageBound) {
    swMessageBound = true;
    navigator.serviceWorker.addEventListener("message", (event) => {
      const data = (event as MessageEvent).data as { type?: string; item?: InboxItem } | undefined;
      if (data?.type === "open-push" && data.item) {
        window.focus();
        openPush(data.item);
      }
    });
  }
  swRegistration ??= navigator.serviceWorker
    .register("/sw.js")
    .then(async (reg) => {
      try {
        await navigator.serviceWorker.ready;
      } catch {
        /* use returned registration */
      }
      return reg;
    })
    .catch(() => {
      swRegistration = undefined;
      return null;
    });
  return swRegistration;
}

type DesktopNotifyOptions = NotificationOptions & {
  renotify?: boolean;
  item?: InboxItem;
  target?: string;
};

/** Delivers an OS notification via ServiceWorkerRegistration.showNotification when available (Chrome's reliable worker path),
 *  falling back to `new Notification` where Service Workers aren't available (e.g. unit tests). */
export async function postDesktopNotification(title: string, options: DesktopNotifyOptions = {}): Promise<"worker" | "window"> {
  const { item, target, ...rest } = options;
  const safeTitle = title || "Localboard";
  const reg = await ensureNotificationWorker();
  if (reg?.showNotification) {
    await reg.showNotification(safeTitle, {
      ...rest,
      ...(item || target ? { data: { item, target } } : {}),
    });
    return "worker";
  }
  const note = new Notification(safeTitle, rest);
  note.onclick = (event) => {
    event.preventDefault();
    window.focus();
    note.close();
    if (target) window.location.assign(target);
    else if (item) openPush(item);
  };
  return "window";
}

/** Linear's `subscribeUser`: turning desktop notifications on is what asks the browser, so the prompt follows a click. When
 *  the browser refuses, Linear's "Error subscribing" toast says where to allow it, and the setting stays off. */
export async function enableDesktopNotifications() {
  let permission = pushPermission();
  if (permission === "default") permission = await Notification.requestPermission();
  if (permission === "granted") {
    inbox.changePush({ enabled: true });
    void postDesktopNotification("Localboard", {
      body: "Desktop notifications are enabled.",
      tag: `localboard-enabled-${Date.now()}`,
    }).catch(() => {});
    return;
  }
  showNotification({
    text: "Error subscribing",
    detail:
      "Please go to your browser settings and grant this site permission to post notifications to enable this feature.",
  });
}
export const disableDesktopNotifications = () => inbox.changePush({ enabled: false });

/** Fires an immediate OS notification so the user can verify browser + macOS Notification Center delivery. */
export async function sendTestDesktopNotification() {
  let permission = pushPermission();
  if (permission === "default") permission = await Notification.requestPermission();
  if (permission !== "granted") {
    showNotification({
      text: "Notifications blocked",
      detail: "Allow notifications for this site in your browser settings first.",
    });
    return;
  }
  try {
    const channel = await postDesktopNotification("Localboard", {
      body: "Desktop notifications are working.",
      tag: `localboard-test-${Date.now()}`,
    });
    showNotification({
      text: `Test notification sent (${channel})`,
      detail: "If no banner appeared, check System Settings › Notifications › Google Chrome and Focus mode.",
    });
  } catch (error) {
    showNotification({
      text: "Could not send notification",
      detail: error instanceof Error ? error.message : "Check browser and OS notification settings for Google Chrome.",
    });
  }
}

/** Opens what a clicked notification is about: the issue, at its comment for a comment, as Jira's link does; a row whose
 *  issue isn't mirrored opens in the inbox. */
function openPush(item: InboxItem) {
  const issue = get().issues.get(item.key);
  if (!issue) return selectRow(item);
  navigate({
    board: issueBoardId(issue),
    selected: issue.key,
    panel: true,
    view: get().view,
    ...(item.document ? { document: item.document } : {}),
  });
  const anchor = commentAnchor(item);
  if (anchor) showAnchorSoon(anchor);
}

async function show(push: Push) {
  const { title, body } = pushContent(push);
  const target = push.note.link || push.item.link;
  const external = !get().issues.has(push.item.key) && /^https?:\/\//i.test(target);
  await postDesktopNotification(title, {
    body,
    tag: push.note.kind === "reminder" ? push.item.id : push.note.id,
    item: { ...push.item, link: push.note.link || push.item.link, commentId: push.note.commentId },
    ...(external ? { target } : {}),
  });
  if (push.note.kind !== "reminder") {
    void fetchApi("/api/inbox/activity", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source: notificationSource(push.item), id: push.note.id }),
      keepalive: true,
    }).catch(() => {});
  }
}

async function deliver(pushes: Push[]) {
  const key = `localboard:inbox-pushed:v1:${get().namespace}`;
  const run = async () => {
    const delivered = new Set(readStored(
      key,
      (value) => (Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : []),
      [],
    ));
    for (const push of pushes) {
      if (delivered.has(push.note.id)) continue;
      if (!(await show(push).then(() => true, () => false))) continue;
      delivered.add(push.note.id);
      try {
        localStorage.setItem(key, JSON.stringify([...delivered].slice(-500)));
      } catch {
        // The stable notification tag still identifies this event.
      }
    }
  };
  if (navigator.locks) await navigator.locks.request(key, run);
  else await run();
}

/** A reminder is pushed as it is delivered, in the tab that is looked at too: it was asked for, for this moment. The browser's
 *  permission is its switch (setting a reminder asks for it), so "Enable desktop notifications", which is about Jira's
 *  notifications, needn't be on; turning its category off still silences it. */
export function pushReminder(item: InboxItem) {
  if (pushPermission() !== "granted" || !pushCategoryOn(inbox.pushState(), "reminders")) return;
  void deliver([{ item, note: { ...item, id: item.head } }]);
}

/** The notifications each account's feed held when this tab first fetched it, and every one fetched since. */
const knownBy = new Map<string, Set<string>>();
const PRESENCE_INTERVAL = 15_000;
const presenceKey = (namespace: string) => `localboard:inbox-presence:v1:${namespace}`;
const presenceAt = (namespace: string) =>
  readStored(presenceKey(namespace), (value) => typeof value === "number" ? value : 0, 0);

async function reconcileCatchUp(namespace: string) {
  if (!namespace || !navigator.onLine) return;
  const key = presenceKey(namespace);
  const run = async () => {
    const since = presenceAt(namespace);
    const now = Date.now();
    if (since && now - since >= 2 * PRESENCE_INTERVAL) {
      const response = await fetchApi(`/api/inbox/catch-up?since=${since}`, { signal: AbortSignal.timeout(10_000) });
      if (!response.ok) return;
      const payload: unknown = await response.json();
      if (!payload || typeof payload !== "object" || !("count" in payload) || !("through" in payload) ||
        typeof payload.count !== "number" || typeof payload.through !== "number") return;
      const { count, through } = payload;
      if (count > 0) {
        const title = `${count} ${count === 1 ? "update" : "updates"} while you were away`;
        if (inbox.pushState().enabled && pushPermission() === "granted") {
          const tag = `localboard-catch-up:${since}`;
          const registration = await ensureNotificationWorker();
          const existing = registration && await registration.getNotifications({ tag });
          if (!existing?.length) {
            await postDesktopNotification(title, {
              body: "Open Inbox to catch up.",
              tag,
              target: new URL(appPath("/inbox"), window.location.origin).href,
            });
          }
        } else {
          showNotification({ text: title, detail: "Open Inbox to catch up." });
        }
        const ack = await fetchApi("/api/inbox/catch-up", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ since, through }),
          keepalive: true,
        });
        if (!ack.ok) return;
      }
    }
    localStorage.setItem(key, JSON.stringify(now));
  };
  if (navigator.locks) await navigator.locks.request(key, run);
  else await run();
}

/** The first fetched feed is the baseline. Later fetches can deliver from any screen or tab. */
export function InboxPushDelivery() {
  const { data, dataUpdatedAt } = useFeed("all");
  const namespace = useStore((state) => state.namespace);
  const ready = dataUpdatedAt > 0;
  useEffect(() => {
    if (pushPermission() === "granted") void ensureNotificationWorker();
  }, []);
  useEffect(() => {
    if (!namespace || !ready) return;
    const catchUp = () => void reconcileCatchUp(namespace).catch(() => {});
    catchUp();
    const timer = setInterval(catchUp, PRESENCE_INTERVAL);
    window.addEventListener("online", catchUp);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", catchUp);
    };
  }, [namespace, ready]);
  useEffect(() => {
    // The feed shown from storage at load isn't Jira's yet.
    if (!dataUpdatedAt) return;
    const items = itemsOf(data),
      namespace = get().namespace,
      known = knownBy.get(namespace);
    const lastSeen = presenceAt(namespace);
    const catchingUp = lastSeen && Date.now() - lastSeen >= 2 * PRESENCE_INTERVAL;
    if (known && !catchingUp && pushPermission() === "granted") {
      const pushes = newPushes(items, {
        settings: inbox.pushState(),
        known,
        local: inbox.localState(),
        priorityInbox: inbox.viewState().priorityInbox,
        me: ME.name,
        now: Date.now(),
      });
      if (pushes.length) void deliver(pushes);
    }
    knownBy.set(namespace, new Set([...(known ?? []), ...noteIds(items)]));
  }, [data, dataUpdatedAt]);
  return null;
}
