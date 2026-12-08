#[cfg(target_os = "macos")]
mod macos_notifications;

use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::atomic::{AtomicI32, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{
    Manager, RunEvent, TitleBarStyle, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;
use tauri_plugin_updater::UpdaterExt;

struct SidecarState {
    child: Mutex<Option<CommandChild>>,
}

/// Deep-link and server-origin coordination state. Accessed on the main thread when dispatching
/// navigations so cold-start readiness can never overwrite a warm deep link.
#[derive(Default)]
struct DeepLinkCoordinator {
    origin: Option<String>,
    pending_path: Option<String>,
    server_loaded: bool,
    startup_error: Option<String>,
}

impl DeepLinkCoordinator {
    fn queue_or_resolve(&mut self, path: String) -> Option<Url> {
        if let Some(origin) = &self.origin {
            Url::parse(&format!("{origin}{path}")).ok()
        } else {
            self.pending_path = Some(path);
            None
        }
    }

    fn set_ready(&mut self, ready_url: Url) -> Url {
        let origin = ready_url.origin().ascii_serialization();
        self.origin = Some(origin.clone());
        match self.pending_path.take() {
            Some(path) => Url::parse(&format!("{origin}{path}")).unwrap_or(ready_url),
            None => ready_url,
        }
    }

    /// Evaluates whether a WebView navigation should proceed inside the app.
    /// Allows `tauri://` only until the local server has actually navigated (preventing a cold-start
    /// race where fast `LOCALBOARD_READY` cancels the initial splash before any page commits),
    /// then blocks back-swipes from returning to the splash once the server is live.
    fn should_allow_navigation(&mut self, url: &Url) -> bool {
        if url.scheme() == "tauri" {
            return !self.server_loaded;
        }
        if is_local_app_url(url, &self.origin) {
            if matches!(url.scheme(), "http" | "https") {
                self.server_loaded = true;
            }
            return true;
        }
        false
    }
}

struct NavigationState {
    coordinator: Mutex<DeepLinkCoordinator>,
}

impl SidecarState {
    fn kill(&self) {
        if let Ok(mut guard) = self.child.lock() {
            if let Some(child) = guard.take() {
                let _ = child.kill();
            }
        }
    }
}

/// The click payload of each native notification still on screen. WKWebView always denies the Web Notification API,
/// so the page hands notifications to Rust instead; what a click should open waits here until the user acts on it.
#[derive(Default)]
struct NotificationState {
    payloads: Mutex<HashMap<i32, Value>>,
    next_id: AtomicI32,
}

/// Notifications the user never clicked are dropped once this many wait, so a long-running window cannot grow forever.
const MAX_PENDING_NOTIFICATIONS: usize = 200;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateStatus {
    phase: String,
    current_version: String,
    version: Option<String>,
    progress: Option<u8>,
    error: Option<String>,
}

struct UpdateState {
    status: Mutex<UpdateStatus>,
    is_dev: bool,
}

fn publish_update_status(app: &tauri::AppHandle, next: UpdateStatus) {
    if let Some(state) = app.try_state::<UpdateState>() {
        if let Ok(mut guard) = state.status.lock() {
            *guard = next.clone();
        }
    }
    if let Some(window) = app.get_webview_window("main") {
        if let Ok(val) = serde_json::to_value(&next) {
            let arg = embed_js_json(&val);
            let _ = window.eval(format!(
                "window.localboardUpdateStatus && window.localboardUpdateStatus(JSON.parse(\"{arg}\"))"
            ));
        }
    }
}

async fn run_update_check(app: tauri::AppHandle, interactive: bool) {
    let current_version = app.package_info().version.to_string();
    let is_dev = app.try_state::<UpdateState>().is_some_and(|s| s.is_dev);
    if is_dev {
        if interactive {
            publish_update_status(
                &app,
                UpdateStatus {
                    phase: "up-to-date".into(),
                    current_version,
                    version: None,
                    progress: None,
                    error: None,
                },
            );
        }
        return;
    }
    if interactive {
        publish_update_status(
            &app,
            UpdateStatus {
                phase: "checking".into(),
                current_version: current_version.clone(),
                version: None,
                progress: None,
                error: None,
            },
        );
    }
    let updater = match app.updater() {
        Ok(u) => u,
        Err(err) => {
            if interactive {
                publish_update_status(
                    &app,
                    UpdateStatus {
                        phase: "error".into(),
                        current_version,
                        version: None,
                        progress: None,
                        error: Some(err.to_string()),
                    },
                );
            }
            return;
        }
    };
    match updater.check().await {
        Ok(Some(update)) => {
            publish_update_status(
                &app,
                UpdateStatus {
                    phase: "available".into(),
                    current_version,
                    version: Some(update.version),
                    progress: None,
                    error: None,
                },
            );
        }
        Ok(None) => {
            if interactive {
                publish_update_status(
                    &app,
                    UpdateStatus {
                        phase: "up-to-date".into(),
                        current_version,
                        version: None,
                        progress: None,
                        error: None,
                    },
                );
            }
        }
        Err(err) => {
            if interactive {
                publish_update_status(
                    &app,
                    UpdateStatus {
                        phase: "error".into(),
                        current_version,
                        version: None,
                        progress: None,
                        error: Some(err.to_string()),
                    },
                );
            }
        }
    }
}

#[tauri::command]
fn desktop_update_status(state: tauri::State<'_, UpdateState>) -> Result<UpdateStatus, String> {
    state
        .status
        .lock()
        .map(|g| g.clone())
        .map_err(|_| "update state is unavailable".to_string())
}

#[tauri::command]
async fn desktop_check_update(app: tauri::AppHandle) -> Result<(), String> {
    run_update_check(app, true).await;
    Ok(())
}

#[tauri::command]
async fn desktop_install_update(app: tauri::AppHandle) -> Result<(), String> {
    let current_version = app.package_info().version.to_string();
    let updater = app.updater().map_err(|e| e.to_string())?;
    let Some(update) = updater.check().await.map_err(|e| e.to_string())? else {
        publish_update_status(
            &app,
            UpdateStatus {
                phase: "up-to-date".into(),
                current_version,
                version: None,
                progress: None,
                error: None,
            },
        );
        return Ok(());
    };
    let next_version = update.version.clone();
    publish_update_status(
        &app,
        UpdateStatus {
            phase: "downloading".into(),
            current_version: current_version.clone(),
            version: Some(next_version.clone()),
            progress: Some(0),
            error: None,
        },
    );
    let mut downloaded: u64 = 0;
    let progress_app = app.clone();
    let progress_cur = current_version.clone();
    let progress_ver = next_version.clone();
    let res = update
        .download_and_install(
            move |chunk, total| {
                downloaded += chunk as u64;
                let pct = total
                    .filter(|&t| t > 0)
                    .map(|t| ((downloaded.saturating_mul(100)) / t).min(100) as u8);
                publish_update_status(
                    &progress_app,
                    UpdateStatus {
                        phase: "downloading".into(),
                        current_version: progress_cur.clone(),
                        version: Some(progress_ver.clone()),
                        progress: pct,
                        error: None,
                    },
                );
            },
            || {},
        )
        .await;
    if let Err(err) = res {
        publish_update_status(
            &app,
            UpdateStatus {
                phase: "error".into(),
                current_version,
                version: Some(next_version),
                progress: None,
                error: Some(err.to_string()),
            },
        );
        return Err(err.to_string());
    }
    publish_update_status(
        &app,
        UpdateStatus {
            phase: "ready".into(),
            current_version,
            version: Some(next_version),
            progress: Some(100),
            error: None,
        },
    );
    if let Some(state) = app.try_state::<SidecarState>() {
        state.kill();
    }
    app.restart();
}

/// Shows a native OS notification for the page. `payload` is what a click opens: `{ item }` for an issue in the
/// app, or `{ target }` for a Jira link the app does not mirror.
#[tauri::command]
async fn desktop_notify(
    app: tauri::AppHandle,
    state: tauri::State<'_, NotificationState>,
    title: String,
    body: String,
    payload: Option<Value>,
) -> Result<(), String> {
    let id = state.next_id.fetch_add(1, Ordering::Relaxed);
    if let Some(payload) = payload {
        let mut payloads = state
            .payloads
            .lock()
            .map_err(|_| "notification state is unavailable".to_string())?;
        if payloads.len() >= MAX_PENDING_NOTIFICATIONS {
            if let Some(oldest) = payloads.keys().min().copied() {
                payloads.remove(&oldest);
            }
        }
        payloads.insert(id, payload);
    }
    let title = if app.config().identifier.ends_with(".dev") && title == "LocalBoard" {
        "LocalBoard Dev".to_string()
    } else {
        title
    };
    #[cfg(target_os = "macos")]
    {
        if macos_notifications::is_bundled_app() {
            let req_id = format!("lb-{id}");
            return macos_notifications::show_notification(&req_id, &title, &body).await;
        }
    }
    app.notification()
        .builder()
        .id(id)
        .title(title)
        .body(body)
        .show()
        .map_err(|error| error.to_string())
}

fn handle_notification_click(app: &tauri::AppHandle, id: i32) {
    let payload = app
        .state::<NotificationState>()
        .payloads
        .lock()
        .ok()
        .and_then(|mut payloads| payloads.remove(&id));
    // A click with no payload (e.g. a test or confirmation banner) still brings the app forward.
    let Some(payload) = payload else {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
        return;
    };
    // Only an absolute http(s) link ever leaves the app; anything else is ignored.
    if let Some(target) = payload.get("target").and_then(Value::as_str) {
        if is_external_http_url(target) {
            open_external_url(app, target);
        }
        return;
    }
    // An in-app item: show and focus the window, then let the page open the exact issue/comment.
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
        if payload.get("item").is_some() {
            let arg = embed_js_json(&payload);
            let _ = window.eval(format!(
                "window.__localboardOpenPush && window.__localboardOpenPush(JSON.parse(\"{arg}\"))"
            ));
        }
    }
}

fn is_local_app_url(url: &Url, allowed_origin: &Option<String>) -> bool {
    match url.scheme() {
        "tauri" | "about" | "blob" | "data" => true,
        "http" => {
            // Only the exact origin the sidecar reported: another localhost port is not this app.
            allowed_origin
                .as_deref()
                .is_some_and(|origin| url.origin().ascii_serialization() == origin)
        }
        _ => false,
    }
}

/// Whether a notification click's `target` may be opened in the user's browser: only absolute http(s) links without
/// embedded credentials. Anything else (empty string, `javascript:`, bare path) never leaves the app.
fn is_external_http_url(raw: &str) -> bool {
    if raw.contains('\r') || raw.contains('\n') || raw.contains('\0') {
        return false;
    }
    match Url::parse(raw) {
        Ok(url) => {
            matches!(url.scheme(), "http" | "https")
                && url.username().is_empty()
                && url.password().is_none()
        }
        Err(_) => false,
    }
}

fn is_valid_issue_key(raw: &str) -> bool {
    let Some((project, number)) = raw.split_once('-') else {
        return false;
    };
    if project.len() < 2 || number.is_empty() {
        return false;
    }
    let mut project_chars = project.chars();
    let Some(first) = project_chars.next() else {
        return false;
    };
    if !first.is_ascii_uppercase() {
        return false;
    }
    if !project_chars.all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_') {
        return false;
    }
    let mut num_chars = number.chars();
    matches!(num_chars.next(), Some('1'..='9')) && num_chars.all(|c| c.is_ascii_digit())
}

fn is_valid_profile_id(raw: &str) -> bool {
    let len = raw.len();
    if len == 0 || len > 60 {
        return false;
    }
    let mut chars = raw.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    (first.is_ascii_lowercase() || first.is_ascii_digit())
        && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

fn is_digits(raw: &str) -> bool {
    !raw.is_empty() && raw.chars().all(|c| c.is_ascii_digit())
}

/// Converts a validated `localboard://` or `localboard-dev://` deep link into a local `/open?...` path.
/// Supports:
/// - `localboard://open?url=<http(s)-url>`
/// - `localboard://open?key=<KEY>[&profile=<id>][&commentId=<id>]`
/// - `localboard://issue/<KEY>[?profile=<id>][#comment-<id>]`
fn deep_link_to_server_path(raw: &str) -> Option<String> {
    let parsed = Url::parse(raw).ok()?;
    if !matches!(parsed.scheme(), "localboard" | "localboard-dev") {
        return None;
    }
    let host = parsed.host_str()?.to_ascii_lowercase();
    let mut out = Url::parse("http://127.0.0.1/open").ok()?;

    match host.as_str() {
        "open" => {
            if let Some((_, target)) = parsed.query_pairs().find(|(k, _)| k == "url") {
                if !is_external_http_url(&target) {
                    return None;
                }
                out.query_pairs_mut().append_pair("url", &target);
            } else if let Some((_, raw_key)) = parsed.query_pairs().find(|(k, _)| k == "key") {
                let key = raw_key.trim().to_ascii_uppercase();
                if !is_valid_issue_key(&key) {
                    return None;
                }
                out.query_pairs_mut().append_pair("key", &key);
                if let Some((_, profile)) = parsed.query_pairs().find(|(k, _)| k == "profile") {
                    if !is_valid_profile_id(&profile) {
                        return None;
                    }
                    out.query_pairs_mut().append_pair("profile", &profile);
                }
                if let Some((_, comment_id)) = parsed.query_pairs().find(|(k, _)| k == "commentId") {
                    if is_digits(&comment_id) {
                        out.query_pairs_mut().append_pair("commentId", &comment_id);
                    }
                }
            } else {
                return None;
            }
        }
        "issue" => {
            let segment = parsed.path().trim_matches('/');
            if segment.is_empty() || segment.contains('/') {
                return None;
            }
            let key = segment.to_ascii_uppercase();
            if !is_valid_issue_key(&key) {
                return None;
            }
            out.query_pairs_mut().append_pair("key", &key);
            if let Some((_, profile)) = parsed.query_pairs().find(|(k, _)| k == "profile") {
                if !is_valid_profile_id(&profile) {
                    return None;
                }
                out.query_pairs_mut().append_pair("profile", &profile);
            }
            let comment_id = parsed
                .query_pairs()
                .find(|(k, _)| k == "commentId")
                .map(|(_, v)| v.into_owned())
                .or_else(|| {
                    parsed
                        .fragment()
                        .and_then(|frag| frag.strip_prefix("comment-"))
                        .map(str::to_string)
                });
            if let Some(cid) = comment_id {
                if is_digits(&cid) {
                    out.query_pairs_mut().append_pair("commentId", &cid);
                }
            }
        }
        _ => return None,
    }

    Some(match out.query() {
        Some(q) => format!("{}?{q}", out.path()),
        None => out.path().to_string(),
    })
}

/// Appends a single canonical `localboard_web=1` to external `*.atlassian.net` URLs leaving the
/// desktop app so the browser extension never bounces them back into LocalBoard. Preserves other
/// query params and hash, is idempotent, and leaves non-Atlassian URLs untouched.
fn with_localboard_web_bypass(raw: &str) -> String {
    let Ok(mut url) = Url::parse(raw) else {
        return raw.to_string();
    };
    if !matches!(url.scheme(), "http" | "https") {
        return raw.to_string();
    }
    let Some(host) = url.host_str() else {
        return raw.to_string();
    };
    let lower = host.to_ascii_lowercase();
    if !lower.ends_with(".atlassian.net") || lower.len() <= ".atlassian.net".len() {
        return raw.to_string();
    }
    let bypass_values: Vec<String> = url
        .query_pairs()
        .filter(|(k, _)| k == "localboard_web")
        .map(|(_, v)| v.into_owned())
        .collect();
    if bypass_values.len() == 1 && bypass_values[0] == "1" {
        return raw.to_string();
    }
    let preserved: Vec<(String, String)> = url
        .query_pairs()
        .filter(|(k, _)| k != "localboard_web")
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    {
        let mut pairs = url.query_pairs_mut();
        pairs.clear();
        for (k, v) in preserved {
            pairs.append_pair(&k, &v);
        }
        pairs.append_pair("localboard_web", "1");
    }
    url.to_string()
}

fn open_external_url(app: &tauri::AppHandle, raw: &str) {
    let target = with_localboard_web_bypass(raw);
    let _ = app.opener().open_url(target, None::<&str>);
}

fn focus_main_window(app: &tauri::AppHandle) -> Option<tauri::WebviewWindow> {
    let window = app.get_webview_window("main")?;
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
    Some(window)
}

/// A notification payload as a JSON string literal safe to embed in a `JSON.parse(...)` expression, so a Jira-supplied
/// title or comment cannot break out of the JavaScript the native click handler evaluates.
fn embed_js_json(value: &Value) -> String {
    let json = serde_json::to_string(value).unwrap_or_else(|_| "null".to_string());
    json.replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('\n', "\\n")
        .replace('\r', "\\r")
        .replace('\u{2028}', "\\u2028")
        .replace('\u{2029}', "\\u2029")
}

const DESKTOP_INIT_SCRIPT: &str = r#"
(() => {
  window.__LOCALBOARD_DESKTOP__ = true;
  document.documentElement.dataset.desktop = "macos";
  const isExternal = (raw) => {
    try {
      const u = new URL(String(raw), window.location.href);
      return (u.protocol === "https:" || u.protocol === "http:" || u.protocol === "mailto:") && u.origin !== window.location.origin ? u.href : null;
    } catch {
      return null;
    }
  };
  document.addEventListener("click", (event) => {
    if (event.defaultPrevented) return;
    const target = event.target;
    const anchor = target && typeof target.closest === "function" ? target.closest("a[href]") : null;
    if (!anchor) return;
    const ext = isExternal(anchor.getAttribute("href") || anchor.href);
    if (!ext) return;
    event.preventDefault();
    window.location.assign(ext);
  }, false);
  const origOpen = window.open;
  window.open = function (url, ...rest) {
    const ext = url ? isExternal(url) : null;
    if (ext) {
      window.location.assign(ext);
      return null;
    }
    return origOpen.call(this, url, ...rest);
  };
})();
"#;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .invoke_handler(tauri::generate_handler![
            desktop_notify,
            desktop_update_status,
            desktop_check_update,
            desktop_install_update,
        ])
        .setup(|app| {
            let nav_state = Arc::new(NavigationState {
                coordinator: Mutex::new(DeepLinkCoordinator::default()),
            });
            let is_dev_app = app.config().identifier.ends_with(".dev");
            app.manage(SidecarState {
                child: Mutex::new(None),
            });
            app.manage(Arc::clone(&nav_state));
            app.manage(NotificationState::default());
            app.manage(UpdateState {
                status: Mutex::new(UpdateStatus {
                    phase: "idle".into(),
                    current_version: app.package_info().version.to_string(),
                    version: None,
                    progress: None,
                    error: None,
                }),
                is_dev: is_dev_app,
            });

            // A click on a native notification opens the issue at its comment in the app, or the Jira page when the
            // app does not mirror that issue, exactly as a click on the browser notification does.
            #[cfg(target_os = "macos")]
            {
                let click_handle = app.handle().clone();
                macos_notifications::init(app.handle(), move |req_id| {
                    let id = req_id
                        .strip_prefix("lb-")
                        .and_then(|s| s.parse::<i32>().ok())
                        .unwrap_or(-1);
                    handle_notification_click(&click_handle, id);
                });
            }
            let notification_handle = app.handle().clone();
            let _ = app.notification().on_action(move |performed| {
                if performed.action_id() != "tap" {
                    return;
                }
                let Some(notification) = performed.notification() else {
                    return;
                };
                handle_notification_click(&notification_handle, notification.id());
            });

            let nav_handle = app.handle().clone();
            let nav_state_for_nav = Arc::clone(&nav_state);
            let nav_state_for_load = Arc::clone(&nav_state);
            let new_win_handle = app.handle().clone();
            let nav_state_for_new_win = Arc::clone(&nav_state);

            let window_title = if is_dev_app { "LocalBoard Dev" } else { "LocalBoard" };

            let mut builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title(window_title)
                .inner_size(1440.0, 900.0)
                .min_inner_size(960.0, 600.0)
                .initialization_script(DESKTOP_INIT_SCRIPT)
                .initialization_script(if is_dev_app {
                    r#"document.documentElement.dataset.desktopEnv = "dev";"#
                } else {
                    r#"document.documentElement.dataset.desktopEnv = "prod";"#
                })
                .on_page_load(move |win, payload| {
                    if payload.event() != tauri::webview::PageLoadEvent::Finished {
                        return;
                    }
                    let url = payload.url();
                    if url.scheme() == "tauri" {
                        let err = nav_state_for_load
                            .coordinator
                            .lock()
                            .ok()
                            .and_then(|g| g.startup_error.clone());
                        if let Some(detail) = err {
                            let escaped =
                                serde_json::to_string(&detail).unwrap_or_else(|_| "\"Server exited\"".into());
                            let _ = win.eval(&format!(
                                "window.__localboardError && window.__localboardError({escaped})"
                            ));
                        }
                    } else if let Ok(mut coord) = nav_state_for_load.coordinator.lock() {
                        if is_local_app_url(url, &coord.origin) && matches!(url.scheme(), "http" | "https") {
                            coord.server_loaded = true;
                        }
                    }
                })
                .on_navigation(move |url| {
                    let (allowed_nav, origin) = nav_state_for_nav
                        .coordinator
                        .lock()
                        .ok()
                        .map(|mut coord| (coord.should_allow_navigation(url), coord.origin.clone()))
                        .unwrap_or((false, None));
                    if allowed_nav {
                        return true;
                    }
                    if url.scheme() == "tauri" {
                        return false;
                    }
                    open_external_url(&nav_handle, url.as_str());
                    // If a cold-start `/open?url=...` bounced out to an unmatched Jira host while the window
                    // is still on the `tauri://` splash page, load the local app root so it isn't left stuck.
                    if let Some(origin) = origin {
                        if let Some(win) = nav_handle.get_webview_window("main") {
                            let on_splash = win.url().ok().is_some_and(|cur| cur.scheme() == "tauri");
                            if on_splash {
                                if let Ok(home) = Url::parse(&origin) {
                                    let _ = win.navigate(home);
                                }
                            }
                        }
                    }
                    false
                })
                .on_new_window(move |url, _features| {
                    let allowed = nav_state_for_new_win
                        .coordinator
                        .lock()
                        .ok()
                        .and_then(|g| g.origin.clone());
                    if !is_local_app_url(&url, &allowed) {
                        open_external_url(&new_win_handle, url.as_str());
                    }
                    tauri::webview::NewWindowResponse::Deny
                });

            #[cfg(target_os = "macos")]
            {
                builder = builder
                    .title_bar_style(TitleBarStyle::Overlay)
                    .hidden_title(true);
            }

            let window = builder.build()?;

            // Capture any deep link that cold-started the app before the sidecar is ready.
            if let Ok(Some(urls)) = app.deep_link().get_current() {
                if let Some(path) = urls
                    .iter()
                    .rev()
                    .find_map(|u| deep_link_to_server_path(u.as_str()))
                {
                    if let Ok(mut coord) = nav_state.coordinator.lock() {
                        let _ = coord.queue_or_resolve(path);
                    }
                }
            }

            // Handle deep links on the main thread so state transitions and WebView navigation are strictly serialized
            // with cold-start readiness (latest link wins).
            let dl_handle = app.handle().clone();
            let dl_nav = Arc::clone(&nav_state);
            app.deep_link().on_open_url(move |event| {
                let Some(path) = event
                    .urls()
                    .iter()
                    .rev()
                    .find_map(|u| deep_link_to_server_path(u.as_str()))
                else {
                    return;
                };
                let main_handle = dl_handle.clone();
                let main_nav = Arc::clone(&dl_nav);
                let _ = dl_handle.run_on_main_thread(move || {
                    let target = main_nav
                        .coordinator
                        .lock()
                        .ok()
                        .and_then(|mut coord| coord.queue_or_resolve(path));
                    if let Some(win) = focus_main_window(&main_handle) {
                        if let Some(url) = target {
                            let _ = win.navigate(url);
                        }
                    }
                });
            });

            // Enable native macOS two-finger trackpad swipe back/forward gestures in WKWebView.
            #[cfg(target_os = "macos")]
            {
                let _ = window.with_webview(|webview| unsafe {
                    let wk_webview = webview.inner() as *mut objc2::runtime::AnyObject;
                    if !wk_webview.is_null() {
                        let _: () = objc2::msg_send![
                            wk_webview,
                            setAllowsBackForwardNavigationGestures: objc2::runtime::Bool::YES
                        ];
                    }
                });
            }

            // Dev override: point directly at an already-running Localboard server (e.g. http://127.0.0.1:3002).
            if let Ok(dev_url) = std::env::var("LOCALBOARD_DESKTOP_URL") {
                if let Ok(parsed) = Url::parse(&dev_url) {
                    let target = nav_state
                        .coordinator
                        .lock()
                        .ok()
                        .map(|mut coord| coord.set_ready(parsed.clone()))
                        .unwrap_or(parsed);
                    let _ = window.navigate(target);
                    return Ok(());
                }
            }

            // Production: spawn bundled localboard Bun binary in desktop mode and wait for LOCALBOARD_READY.
            let mut args = vec!["start".to_string(), "--desktop".to_string()];
            if is_dev_app {
                args.push("--port".to_string());
                args.push("4748".to_string());
                if let Ok(home) = std::env::var("HOME") {
                    args.push("--home".to_string());
                    args.push(format!("{home}/Library/Application Support/LocalBoard Dev"));
                }
            } else if let Ok(instance) = std::env::var("LOCALBOARD_INSTANCE") {
                if !instance.trim().is_empty() {
                    args.push("--instance".to_string());
                    args.push(instance);
                }
            }

            let sidecar_cmd = app.shell().sidecar("localboard")?.args(&args);
            let (mut rx, child) = sidecar_cmd.spawn()?;

            if let Ok(mut guard) = app.state::<SidecarState>().child.lock() {
                *guard = Some(child);
            }

            let ready_window = window.clone();
            let ready_handle = app.handle().clone();
            let ready_nav = Arc::clone(&nav_state);
            tauri::async_runtime::spawn(async move {
                let mut navigated = false;
                let mut stderr_lines: Vec<String> = Vec::new();
                while let Some(event) = rx.recv().await {
                    match event {
                        CommandEvent::Stdout(line) => {
                            let text = String::from_utf8_lossy(&line);
                            for part in text.lines() {
                                if let Some(url_str) = part.strip_prefix("LOCALBOARD_READY ") {
                                    let trimmed = url_str.trim();
                                    if let Ok(parsed) = Url::parse(trimmed) {
                                        let main_win = ready_window.clone();
                                        let main_nav = Arc::clone(&ready_nav);
                                        let _ = ready_handle.run_on_main_thread(move || {
                                            let target = main_nav
                                                .coordinator
                                                .lock()
                                                .ok()
                                                .map(|mut coord| coord.set_ready(parsed.clone()))
                                                .unwrap_or(parsed);
                                            // Use native WebView navigation (loadRequest) rather than JS location.replace:
                                            // when `:4747` is already running, LOCALBOARD_READY arrives within ~20ms before
                                            // `tauri://localhost/index.html` has committed, so JS eval would be dropped and
                                            // leave WKWebView stuck on a blank white screen.
                                            let _ = main_win.navigate(target);
                                        });
                                        navigated = true;
                                    }
                                }
                            }
                        }
                        CommandEvent::Stderr(line) => {
                            let text = String::from_utf8_lossy(&line).trim().to_string();
                            if !text.is_empty() {
                                eprintln!("[localboard] {text}");
                                stderr_lines.push(text);
                                if stderr_lines.len() > 8 {
                                    stderr_lines.remove(0);
                                }
                            }
                        }
                        CommandEvent::Terminated(payload) => {
                            if !navigated {
                                let detail = if stderr_lines.is_empty() {
                                    format!("Server exited with code {:?}", payload.code)
                                } else {
                                    stderr_lines.join(" — ")
                                };
                                if let Ok(mut coord) = ready_nav.coordinator.lock() {
                                    coord.startup_error = Some(detail.clone());
                                }
                                let escaped = serde_json::to_string(&detail).unwrap_or_else(|_| "\"Server exited\"".into());
                                let _ = ready_window.eval(&format!("window.__localboardError && window.__localboardError({escaped})"));
                            }
                            break;
                        }
                        _ => {}
                    }
                }
            });

            // Silent background update checks on production builds (5s after launch, then every 4 hours).
            if !is_dev_app {
                let update_handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_secs(5)).await;
                    loop {
                        run_update_check(update_handle.clone(), false).await;
                        tokio::time::sleep(std::time::Duration::from_secs(4 * 60 * 60)).await;
                    }
                });
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            // On macOS, clicking the red close button hides the window while keeping local sync warm.
            #[cfg(target_os = "macos")]
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building LocalBoard desktop");

    app.run(|app_handle, event| match event {
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => {
            if let Some(window) = app_handle.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }
        RunEvent::Exit => {
            if let Some(state) = app_handle.try_state::<SidecarState>() {
                state.kill();
            }
        }
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    use super::{
        deep_link_to_server_path, embed_js_json, is_external_http_url, is_local_app_url,
        with_localboard_web_bypass, DeepLinkCoordinator,
    };
    use serde_json::json;
    use tauri::Url;

    #[test]
    fn only_the_reported_server_origin_is_the_app() {
        let allowed = Some("http://127.0.0.1:4747".to_string());
        let local = |raw: &str| is_local_app_url(&Url::parse(raw).unwrap(), &allowed);

        assert!(local("http://127.0.0.1:4747/board/1/all"));
        // Another loopback port, or another loopback host, is not the Localboard server.
        assert!(!local("http://127.0.0.1:4748/"));
        assert!(!local("http://localhost:4747/"));
        assert!(!local("https://example.atlassian.net/browse/TEST-1"));
        // The app's own pages never leave it.
        assert!(local("tauri://localhost/index.html"));
        assert!(local("about:blank"));
        assert!(is_local_app_url(
            &Url::parse("data:text/html,hi").unwrap(),
            &None
        ));
        // Before the sidecar reports its origin, no remote page is the app.
        assert!(!is_local_app_url(
            &Url::parse("http://127.0.0.1:4747/").unwrap(),
            &None
        ));
    }

    #[test]
    fn only_absolute_http_links_leave_the_app() {
        assert!(is_external_http_url("https://example.atlassian.net/browse/TEST-1"));
        assert!(is_external_http_url("http://127.0.0.1:4747/inbox"));
        assert!(!is_external_http_url("javascript:alert(1)"));
        assert!(!is_external_http_url("file:///etc/passwd"));
        assert!(!is_external_http_url("mailto:someone@example.com"));
        assert!(!is_external_http_url(""));
        assert!(!is_external_http_url("/inbox"));
    }

    #[test]
    fn a_payload_embeds_as_an_unbreakable_json_string_literal() {
        let payload = json!({ "item": { "title": "say \"hi\"", "key": "TEST-1" } });
        let embedded = embed_js_json(&payload);
        // Wrapping the escaped JSON in quotes forms a valid string literal that round-trips to the original JSON text.
        let round_tripped: String = serde_json::from_str(&format!("\"{embedded}\""))
            .expect("escaped payload must be a valid JSON string literal");
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&round_tripped).unwrap(),
            payload,
        );
    }

    #[test]
    fn parses_valid_deep_links_and_rejects_unsafe_targets() {
        assert_eq!(
            deep_link_to_server_path(
                "localboard://open?url=https%3A%2F%2Facme.atlassian.net%2Fbrowse%2FVB-123%3FfocusedCommentId%3D55"
            ),
            Some(
                "/open?url=https%3A%2F%2Facme.atlassian.net%2Fbrowse%2FVB-123%3FfocusedCommentId%3D55"
                    .to_string()
            ),
        );
        assert_eq!(
            deep_link_to_server_path("localboard://issue/vb-123"),
            Some("/open?key=VB-123".to_string()),
        );
        assert_eq!(
            deep_link_to_server_path("localboard-dev://issue/PER-7?profile=personal#comment-42"),
            Some("/open?key=PER-7&profile=personal&commentId=42".to_string()),
        );
        assert_eq!(
            deep_link_to_server_path("localboard://open?key=VB-9&profile=personal"),
            Some("/open?key=VB-9&profile=personal".to_string()),
        );

        // Unsafe schemes, wrong protocols, credentials, and malformed inputs must be rejected.
        assert_eq!(deep_link_to_server_path("localboard://open?url=javascript%3Aalert(1)"), None);
        assert_eq!(deep_link_to_server_path("localboard://open?url=file%3A%2F%2F%2Fetc%2Fpasswd"), None);
        assert_eq!(
            deep_link_to_server_path("localboard://open?url=https%3A%2F%2Fuser%3Apass%40acme.atlassian.net%2Fbrowse%2FVB-1"),
            None,
        );
        assert_eq!(deep_link_to_server_path("localboard://open"), None);
        assert_eq!(deep_link_to_server_path("localboard://issue/not-a-key"), None);
        assert_eq!(deep_link_to_server_path("localboard://issue/VB-1/extra"), None);
        assert_eq!(deep_link_to_server_path("localboard://evil/something"), None);
        assert_eq!(deep_link_to_server_path("https://acme.atlassian.net/browse/VB-1"), None);
    }

    #[test]
    fn coordinates_cold_start_and_warm_deep_links_deterministically() {
        let mut coord = DeepLinkCoordinator::default();
        // Two links before ready: latest wins and neither navigates early.
        assert_eq!(coord.queue_or_resolve("/open?key=VB-1".into()), None);
        assert_eq!(coord.queue_or_resolve("/open?key=VB-2".into()), None);
        // Sidecar becomes ready: drains the buffered deep link directly.
        let initial = coord.set_ready(Url::parse("http://127.0.0.1:4747/").unwrap());
        assert_eq!(initial.as_str(), "http://127.0.0.1:4747/open?key=VB-2");
        // Warm link after ready: resolves immediately against the active origin.
        let warm = coord.queue_or_resolve("/open?key=VB-3".into());
        assert_eq!(warm.unwrap().as_str(), "http://127.0.0.1:4747/open?key=VB-3");
    }

    #[test]
    fn appends_localboard_web_bypass_only_to_atlassian_urls() {
        assert_eq!(
            with_localboard_web_bypass(
                "https://acme.atlassian.net/browse/VB-1?focusedCommentId=10#comment-10"
            ),
            "https://acme.atlassian.net/browse/VB-1?focusedCommentId=10&localboard_web=1#comment-10",
        );
        // Idempotent when already canonical.
        let already = "https://acme.atlassian.net/browse/VB-1?localboard_web=1#comment-10";
        assert_eq!(with_localboard_web_bypass(already), already);
        // Canonicalizes duplicate or non-1 localboard_web params to a single localboard_web=1.
        assert_eq!(
            with_localboard_web_bypass(
                "https://acme.atlassian.net/browse/VB-1?localboard_web=0&localboard_web=1&foo=bar#comment-10"
            ),
            "https://acme.atlassian.net/browse/VB-1?foo=bar&localboard_web=1#comment-10",
        );

        // Non-Atlassian and non-http(s) URLs stay untouched.
        let gh = "https://github.com/org/repo/pull/42?tab=files#diff-1";
        assert_eq!(with_localboard_web_bypass(gh), gh);
        let bare = "https://atlassian.net/browse/VB-1";
        assert_eq!(with_localboard_web_bypass(bare), bare);
        let mail = "mailto:dev@example.com";
        assert_eq!(with_localboard_web_bypass(mail), mail);
    }

    #[test]
    fn splash_is_not_blocked_before_server_navigates_but_blocked_afterwards() {
        let mut coord = DeepLinkCoordinator::default();
        let splash = Url::parse("tauri://localhost/index.html").unwrap();
        let server_home = Url::parse("http://127.0.0.1:4747/").unwrap();
        let external = Url::parse("https://acme.atlassian.net/browse/VB-1").unwrap();

        // Fast LOCALBOARD_READY arrives before WKWebView finishes loading the initial splash.
        coord.set_ready(server_home.clone());
        assert!(coord.should_allow_navigation(&splash));
        assert!(!coord.should_allow_navigation(&external));

        // Once the local server URL navigates, back-swipes to the splash are blocked.
        assert!(coord.should_allow_navigation(&server_home));
        assert!(!coord.should_allow_navigation(&splash));
    }
}
