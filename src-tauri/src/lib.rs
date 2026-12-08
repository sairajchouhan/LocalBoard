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
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;
use tauri_plugin_updater::UpdaterExt;

struct SidecarState {
    child: Mutex<Option<CommandChild>>,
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
            let _ = app.opener().open_url(target, None::<&str>);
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

/// Whether a notification click's `target` may be opened in the user's browser: only absolute http(s) links. Anything
/// else (an empty string, `javascript:`, a bare path) never leaves the app, matching the Service Worker's guard.
fn is_external_http_url(raw: &str) -> bool {
    match Url::parse(raw) {
        Ok(url) => matches!(url.scheme(), "http" | "https"),
        Err(_) => false,
    }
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
            let server_origin: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
            let is_dev_app = app.config().identifier.ends_with(".dev");
            app.manage(SidecarState {
                child: Mutex::new(None),
            });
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
            let nav_origin = Arc::clone(&server_origin);
            let new_win_handle = app.handle().clone();
            let new_win_origin = Arc::clone(&server_origin);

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
                .on_navigation(move |url| {
                    let allowed = nav_origin.lock().ok().and_then(|g| g.clone());
                    // Never let a back-swipe return to the startup loading splash once the server is live.
                    if allowed.is_some() && url.scheme() == "tauri" {
                        return false;
                    }
                    if is_local_app_url(url, &allowed) {
                        return true;
                    }
                    let _ = nav_handle.opener().open_url(url.as_str(), None::<&str>);
                    false
                })
                .on_new_window(move |url, _features| {
                    let allowed = new_win_origin.lock().ok().and_then(|g| g.clone());
                    if !is_local_app_url(&url, &allowed) {
                        let _ = new_win_handle.opener().open_url(url.as_str(), None::<&str>);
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
                    if let Ok(mut guard) = server_origin.lock() {
                        *guard = Some(parsed.origin().ascii_serialization());
                    }
                    let _ = window.navigate(parsed);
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
            let ready_origin = Arc::clone(&server_origin);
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
                                        if let Ok(mut guard) = ready_origin.lock() {
                                            *guard = Some(parsed.origin().ascii_serialization());
                                        }
                                        // Replace the startup splash entry so a two-finger back-swipe cannot return to it.
                                        let replaced = serde_json::to_string(parsed.as_str())
                                            .ok()
                                            .and_then(|escaped| {
                                                ready_window
                                                    .eval(&format!("window.location.replace({escaped})"))
                                                    .ok()
                                            })
                                            .is_some();
                                        if !replaced {
                                            let _ = ready_window.navigate(parsed);
                                        }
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
    use super::{embed_js_json, is_external_http_url, is_local_app_url};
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
}
