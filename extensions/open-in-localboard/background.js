const DEFAULTS = { enabled: true };

async function syncBadge() {
  const { enabled } = await chrome.storage.sync.get(DEFAULTS);
  if (enabled === false) {
    await chrome.action.setBadgeText({ text: "OFF" });
    await chrome.action.setBadgeBackgroundColor({ color: "#6b7280" });
  } else {
    await chrome.action.setBadgeText({ text: "" });
  }
}

chrome.runtime.onInstalled.addListener(() => {
  void syncBadge();
});

chrome.runtime.onStartup.addListener(() => {
  void syncBadge();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "sync" && "enabled" in changes) {
    void syncBadge();
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.type !== "close-handoff-tab") return false;
  const tabId = sender.tab?.id;
  const windowId = sender.tab?.windowId;
  if (typeof tabId !== "number" || typeof windowId !== "number") {
    sendResponse({ closed: false });
    return false;
  }
  chrome.windows
    .get(windowId)
    .then((win) => {
      // Only close when OS focus has actually left Chrome (e.g. macOS switched to LocalBoard.app),
      // never while Chrome's one-time "Always allow ... to open LocalBoard" modal is still focused.
      if (win && win.focused === false) {
        return chrome.tabs.remove(tabId).then(() => ({ closed: true }));
      }
      return { closed: false };
    })
    .then(sendResponse)
    .catch(() => sendResponse({ closed: false }));
  return true;
});
