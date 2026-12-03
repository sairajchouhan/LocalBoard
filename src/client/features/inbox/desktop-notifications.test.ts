import { expect, test } from "bun:test";
import { postDesktopNotification, shouldDeliverDesktopPush } from "./desktop-notifications";

test("shouldDeliverDesktopPush delivers on boards, issues, and background tabs, suppressing only when focused on Inbox", () => {
  expect(shouldDeliverDesktopPush("visible", true, true)).toBe(false);
  expect(shouldDeliverDesktopPush("visible", true, false)).toBe(true);
  expect(shouldDeliverDesktopPush("visible", false, true)).toBe(true);
  expect(shouldDeliverDesktopPush("hidden", false, true)).toBe(true);
  expect(shouldDeliverDesktopPush("hidden", true, true)).toBe(true);
});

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
