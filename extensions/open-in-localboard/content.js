(() => {
  const SESSION_BYPASS_KEY = "localboard_web_tab";
  const ISSUE_KEY_RE = /^[A-Z][A-Z0-9_]+-[1-9]\d*$/;
  const BROWSE_PATH_RE = /^\/browse\/([^/]+)\/?$/;
  const JIRA_ISSUES_PATH_RE = /^\/jira\/(?:software|core|servicedesk)\/(?:.+\/)?issues\/([^/]+)\/?$/i;

  function parseIssueKey(raw) {
    if (!raw) return null;
    let key;
    try {
      key = decodeURIComponent(raw).trim().toUpperCase();
    } catch {
      return null;
    }
    return ISSUE_KEY_RE.test(key) ? key : null;
  }

  function extractJiraIssueKey(url) {
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    const pathname = url.pathname;
    if (pathname === "/wiki" || pathname.startsWith("/wiki/")) return null;
    const rawKey =
      BROWSE_PATH_RE.exec(pathname)?.[1] ??
      JIRA_ISSUES_PATH_RE.exec(pathname)?.[1] ??
      url.searchParams.get("selectedIssue");
    return parseIssueKey(rawKey);
  }

  function withWebBypass(url) {
    const next = new URL(url.toString());
    next.searchParams.set("localboard_web", "1");
    return next.toString();
  }

  function normalizeHosts(raw) {
    if (Array.isArray(raw)) {
      return raw.map((h) => String(h).trim().toLowerCase()).filter(Boolean);
    }
    if (typeof raw === "string") {
      return raw
        .split(/[\s,]+/)
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean);
    }
    return [];
  }

  let currentUrl;
  try {
    currentUrl = new URL(window.location.href);
  } catch {
    return;
  }

  // Respect explicit ?localboard_web=1 escape hatch and keep this tab on Jira Web for its session.
  // Strip the query param from the address bar so copied Jira URLs stay clean.
  if (currentUrl.searchParams.getAll("localboard_web").includes("1")) {
    try {
      sessionStorage.setItem(SESSION_BYPASS_KEY, "1");
    } catch {
      // Ignore storage errors in restricted contexts.
    }
    try {
      const clean = new URL(currentUrl.toString());
      clean.searchParams.delete("localboard_web");
      window.history.replaceState(null, "", clean.toString());
    } catch {
      // Ignore history errors in restricted contexts.
    }
    return;
  }

  try {
    if (sessionStorage.getItem(SESSION_BYPASS_KEY) === "1") return;
  } catch {
    // Ignore storage errors in restricted contexts.
  }

  const issueKey = extractJiraIssueKey(currentUrl);
  if (!issueKey) return;

  const DEFAULTS = { enabled: true, autoClose: true, allowedHosts: [] };

  chrome.storage.sync.get(DEFAULTS, (settings) => {
    if (chrome.runtime.lastError) return;
    if (settings.enabled === false) return;

    let liveUrl;
    try {
      liveUrl = new URL(window.location.href);
    } catch {
      return;
    }
    if (liveUrl.searchParams.getAll("localboard_web").includes("1")) return;
    const liveKey = extractJiraIssueKey(liveUrl);
    if (!liveKey) return;

    const allowedHosts = normalizeHosts(settings.allowedHosts);
    const host = liveUrl.hostname.toLowerCase();
    if (allowedHosts.length > 0 && !allowedHosts.includes(host)) return;

    const deepLink = `localboard://open?url=${encodeURIComponent(liveUrl.toString())}`;
    const webFallbackUrl = withWebBypass(liveUrl);
    const canAutoClose = settings.autoClose !== false && window.history.length <= 1;

    let disarmAutoClose = () => {};
    if (canAutoClose) {
      let armed = true;
      let closeTimer;
      let disarmTimer;

      const onFocusLost = () => {
        if (!armed) return;
        clearTimeout(closeTimer);
        closeTimer = setTimeout(() => {
          if (!armed) return;
          if (!document.hasFocus() || document.visibilityState === "hidden") {
            chrome.runtime.sendMessage({ type: "close-handoff-tab" }, (res) => {
              if (res && res.closed) disarmAutoClose();
            });
          }
        }, 350);
      };

      const onVisibilityChange = () => {
        if (document.visibilityState === "hidden") onFocusLost();
      };

      const onUserInteraction = () => disarmAutoClose();

      disarmAutoClose = () => {
        if (!armed) return;
        armed = false;
        clearTimeout(closeTimer);
        clearTimeout(disarmTimer);
        window.removeEventListener("blur", onFocusLost);
        document.removeEventListener("visibilitychange", onVisibilityChange);
        window.removeEventListener("pointerdown", onUserInteraction, true);
        window.removeEventListener("keydown", onUserInteraction, true);
      };

      window.addEventListener("blur", onFocusLost);
      document.addEventListener("visibilitychange", onVisibilityChange);
      window.addEventListener("pointerdown", onUserInteraction, true);
      window.addEventListener("keydown", onUserInteraction, true);
      // Only keep auto-close armed briefly after handoff so a cancelled dialog or unclosed tab never vanishes later.
      disarmTimer = setTimeout(disarmAutoClose, 3000);
    }

    renderBanner(liveKey, webFallbackUrl, disarmAutoClose);
    window.location.replace(deepLink);
  });

  function renderBanner(key, webFallbackUrl, onFallback) {
    const mount = () => {
      if (document.getElementById("localboard-handoff-banner")) return;
      const root = document.createElement("div");
      root.id = "localboard-handoff-banner";
      root.setAttribute("role", "status");
      root.style.cssText = [
        "position:fixed",
        "top:16px",
        "right:16px",
        "z-index:2147483647",
        "display:flex",
        "align-items:center",
        "gap:12px",
        "padding:10px 14px",
        "border-radius:10px",
        "background:#18181b",
        "color:#f4f4f5",
        "border:1px solid rgba(255,255,255,0.12)",
        "box-shadow:0 10px 30px rgba(0,0,0,0.35)",
        "font:500 13px/1.4 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif",
      ].join(";");

      const label = document.createElement("span");
      label.textContent = `Opening ${key} in LocalBoard…`;

      const button = document.createElement("a");
      button.href = webFallbackUrl;
      button.textContent = "Open in Jira Web instead";
      button.style.cssText = [
        "color:#93c5fd",
        "text-decoration:none",
        "font-weight:600",
        "white-space:nowrap",
      ].join(";");
      button.addEventListener("click", () => {
        onFallback();
        try {
          sessionStorage.setItem(SESSION_BYPASS_KEY, "1");
        } catch {
          // Ignore storage errors.
        }
      });

      root.append(label, button);
      (document.body || document.documentElement).appendChild(root);
    };

    if (document.body) {
      mount();
    } else {
      document.addEventListener("DOMContentLoaded", mount, { once: true });
    }
  }
})();
