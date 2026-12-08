const DEFAULTS = {
  enabled: true,
  autoClose: true,
  allowedHosts: [],
};

const enabledInput = document.getElementById("enabled");
const autoCloseInput = document.getElementById("auto-close");
const allowedHostsInput = document.getElementById("allowed-hosts");
const statusPill = document.getElementById("status-pill");
const savedIndicator = document.getElementById("saved-indicator");

let savedTimer;

function showSaved() {
  savedIndicator.dataset.visible = "true";
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => {
    savedIndicator.dataset.visible = "false";
  }, 1200);
}

function updateStatus(enabled) {
  statusPill.textContent = enabled ? "Active" : "Paused";
  statusPill.dataset.active = enabled ? "true" : "false";
}

function parseHostList(text) {
  const hosts = [];
  for (const raw of text.split(/[\s,]+/)) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed.includes("://") ? trimmed : `https://${trimmed}`);
      const host = parsed.hostname.toLowerCase();
      if (host && !hosts.includes(host)) hosts.push(host);
    } catch {
      // Skip malformed host entries.
    }
  }
  return hosts;
}

function saveSettings(patch) {
  chrome.storage.sync.set(patch, () => {
    if (!chrome.runtime.lastError) showSaved();
  });
}

chrome.storage.sync.get(DEFAULTS, (settings) => {
  if (chrome.runtime.lastError) return;
  const enabled = settings.enabled !== false;
  enabledInput.checked = enabled;
  autoCloseInput.checked = settings.autoClose !== false;
  allowedHostsInput.value = Array.isArray(settings.allowedHosts) ? settings.allowedHosts.join("\n") : "";
  updateStatus(enabled);
});

enabledInput.addEventListener("change", () => {
  const enabled = enabledInput.checked;
  updateStatus(enabled);
  saveSettings({ enabled });
});

autoCloseInput.addEventListener("change", () => {
  saveSettings({ autoClose: autoCloseInput.checked });
});

let hostsTimer;
function flushAllowedHosts() {
  clearTimeout(hostsTimer);
  saveSettings({ allowedHosts: parseHostList(allowedHostsInput.value) });
}
allowedHostsInput.addEventListener("input", () => {
  clearTimeout(hostsTimer);
  hostsTimer = setTimeout(flushAllowedHosts, 250);
});
allowedHostsInput.addEventListener("blur", flushAllowedHosts);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") flushAllowedHosts();
});
