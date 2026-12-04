import { expect, test } from "bun:test";
import type { InboxItem } from "@/shared/inbox-model";
import { nativeNotifications, postDesktopNotification, pullPendingPushFrom, pushPermission } from "./desktop-notifications";

type DesktopGlobals = {
  window?: unknown;
  __LOCALBOARD_DESKTOP__?: boolean;
  __TAURI_INTERNALS__?: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
};
const desktop = globalThis as unknown as DesktopGlobals;

function withDesktop(invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>) {
  // `store.test.ts` defines a non-writable `window` when both files share a process, so define it writably here.
  Object.defineProperty(desktop, "window", { configurable: true, writable: true, value: globalThis });
  desktop.__LOCALBOARD_DESKTOP__ = true;
  desktop.__TAURI_INTERNALS__ = { invoke };
  return () => {
    delete desktop.window;
    delete desktop.__LOCALBOARD_DESKTOP__;
    delete desktop.__TAURI_INTERNALS__;
  };
}

test("postDesktopNotification prefers ServiceWorkerRegistration.showNotification when available", async () => {
  const shown: { title: string; options: NotificationOptions & { renotify?: boolean } }[] = [];
  const fakeReg = {
    showNotification: async (title: string, options: NotificationOptions) => {
      shown.push({ title, options });
    },
  } as unknown as ServiceWorkerRegistration;
  const origDescriptor = Object.getOwnPropertyDescriptor(navigator, "serviceWorker");
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      register: async () => fakeReg,
      ready: Promise.resolve(fakeReg),
      addEventListener: () => {},
    },
  });
  try {
    const channel = await postDesktopNotification("VB-2871", { body: "Merged", tag: "g-1", renotify: true });
    expect(channel).toBe("worker");
    expect(shown).toEqual([{ title: "VB-2871", options: { body: "Merged", tag: "g-1", renotify: true } }]);
  } finally {
    if (origDescriptor) Object.defineProperty(navigator, "serviceWorker", origDescriptor);
    else delete (navigator as unknown as { serviceWorker?: unknown }).serviceWorker;
  }
});

test("the macOS app posts through Tauri's native channel instead of the denied Web Notification API", async () => {
  const calls: { command: string; args?: Record<string, unknown> }[] = [];
  const restore = withDesktop(async (command, args) => {
    calls.push({ command, args });
  });
  try {
    expect(nativeNotifications()).toBe(true);
    // WKWebView always answers "denied"; the native channel does not depend on that permission.
    expect(pushPermission()).toBe("granted");

    const item = { id: "n-1", key: "VB-2871" };
    const channel = await postDesktopNotification("VB-2871", {
      body: "Merged",
      tag: "g-1",
      item: item as never,
    });

    expect(channel).toBe("native");
    expect(calls).toEqual([
      {
        command: "desktop_notify",
        args: {
          title: "VB-2871",
          body: "Merged",
          payload: { item, profile: "default", path: "" },
        },
      },
    ]);
  } finally {
    restore();
  }
});

test("an external notification target travels with the native click payload", async () => {
  const calls: { command: string; args?: Record<string, unknown> }[] = [];
  const restore = withDesktop(async (command, args) => {
    calls.push({ command, args });
  });
  try {
    await postDesktopNotification("Confluence page", {
      body: "Ana shared a page with you",
      target: "https://example.atlassian.net/wiki/spaces/ENG/pages/1",
    });
    expect(calls[0]?.args?.payload).toEqual({
      target: "https://example.atlassian.net/wiki/spaces/ENG/pages/1",
      profile: "default",
      path: "",
    });
  } finally {
    restore();
  }
});

test("pullPendingPushFrom asks the worker for the held push and resolves its exact item", async () => {
  let posted: { message: unknown; transfer: unknown[] } | undefined;
  const fakeReg = {
    active: {
      postMessage: (message: unknown, transfer: unknown[]) => {
        posted = { message, transfer };
      },
    },
  } as unknown as ServiceWorkerRegistration;

  const item = { id: "n-1", key: "VB-2871" } as InboxItem;
  const pending = pullPendingPushFrom(fakeReg, "personal");

  expect(posted?.message).toEqual({ type: "request-push", profile: "personal" });
  // The worker replies over the transferred MessageChannel port, exactly as /sw.js's message handler does.
  (posted!.transfer[0] as MessagePort).postMessage({ type: "open-push", item, profile: "personal" });
  expect(await pending).toEqual(item);
});

test("pullPendingPushFrom times out when the worker never answers", async () => {
  const fakeReg = {
    active: { postMessage: () => {} },
  } as unknown as ServiceWorkerRegistration;
  await expect(pullPendingPushFrom(fakeReg, "personal", 5)).resolves.toBeUndefined();
});

test("pullPendingPushFrom without an active worker resolves to nothing", async () => {
  await expect(pullPendingPushFrom({ active: null } as unknown as ServiceWorkerRegistration, "personal")).resolves
    .toBeUndefined();
});
