/** Desktop notifications for new inbox rows (Linear's Push notifications › Desktop), through the browser's Notification API.
 *  The server already polls Jira's bell and tells open tabs to refetch the feed; each fetch's new rows are pushed here. */
import { useEffect } from "react";
import { commentAnchor, type InboxItem } from "@/shared/inbox-model";
import { newPushes, noteIds, pushCategoryOn, pushContent, type Push } from "@/shared/inbox-push";
import { ME, get, issueBoardId } from "@/client/state/store";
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
};

/** Delivers an OS notification via ServiceWorkerRegistration.showNotification when available (Chrome's reliable worker path),
 *  falling back to `new Notification` where Service Workers aren't available (e.g. unit tests). */
export async function postDesktopNotification(title: string, options: DesktopNotifyOptions = {}): Promise<"worker" | "window"> {
  const { item, ...rest } = options;
  const safeTitle = title || "Localboard";
  const reg = await ensureNotificationWorker();
  if (reg?.showNotification) {
    await reg.showNotification(safeTitle, {
      ...rest,
      ...(item ? { data: { item } } : {}),
    });
    return "worker";
  }
  const note = new Notification(safeTitle, rest);
  note.onclick = (event) => {
    event.preventDefault();
    window.focus();
    note.close();
    if (item) openPush(item);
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

function show(push: Push) {
  const { title, body } = pushContent(push);
  void postDesktopNotification(title, {
    body,
    tag: push.item.id,
    renotify: true,
    item: push.item,
  }).catch(() => {});
}

const CLAIMS = () => `localboard:inbox-pushed:v1:${get().namespace}`;
/** The notifications no other tab has shown yet, now claimed for this one. */
function claim(ids: string[]) {
  const claimed = readStored(
    CLAIMS(),
    (value) => (Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : []),
    [],
  );
  const fresh = ids.filter((id) => !claimed.includes(id));
  try {
    localStorage.setItem(CLAIMS(), JSON.stringify([...claimed, ...fresh].slice(-500)));
  } catch {
    /* a tab that can't store claims may show a notification another tab shows too; the shared tag keeps it one */
  }
  return new Set(fresh);
}
/** Every open tab sees the same new rows; a Web Lock makes the claim check-and-write one step, so only one tab shows each. */
async function deliver(pushes: Push[]) {
  const run = () => {
    const fresh = claim(pushes.map((p) => p.note.id));
    for (const push of pushes) if (fresh.has(push.note.id)) show(push);
  };
  if (navigator.locks) await navigator.locks.request("localboard-inbox-push", run);
  else run();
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

/** Suppress desktop banners only while this tab is focused on the Inbox itself; boards, issues, and background tabs still notify. */
export function shouldDeliverDesktopPush(
  visibility: DocumentVisibilityState = document.visibilityState,
  focused = document.hasFocus(),
  inInbox = get().inbox,
) {
  return !(visibility === "visible" && focused && inInbox);
}

/** Mounted once in the shell. The first fetched feed is the baseline (older rows never notify); each later fetch pushes what
 *  `newPushes` lets through, unless this tab is actively focused on the Inbox itself. */
export function InboxPushDelivery() {
  const { data, dataUpdatedAt } = useFeed("all");
  useEffect(() => {
    if (pushPermission() === "granted") void ensureNotificationWorker();
  }, []);
  useEffect(() => {
    // The feed shown from storage at load isn't Jira's yet.
    if (!dataUpdatedAt) return;
    const items = itemsOf(data),
      namespace = get().namespace,
      known = knownBy.get(namespace);
    if (known && pushPermission() === "granted") {
      const pushes = newPushes(items, {
        settings: inbox.pushState(),
        known,
        local: inbox.localState(),
        priorityInbox: inbox.viewState().priorityInbox,
        me: ME.name,
        now: Date.now(),
      });
      if (pushes.length && shouldDeliverDesktopPush()) void deliver(pushes);
    }
    knownBy.set(namespace, new Set([...(known ?? []), ...noteIds(items)]));
  }, [data, dataUpdatedAt]);
  return null;
}
