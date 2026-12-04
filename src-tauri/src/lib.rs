use std::sync::{Arc, Mutex};
use tauri::{
    Manager, RunEvent, TitleBarStyle, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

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

fn is_local_app_url(url: &Url, allowed_origin: &Option<String>) -> bool {
    match url.scheme() {
        "tauri" | "about" | "blob" | "data" => true,
        "http" => {
            if let Some(origin) = allowed_origin {
                if url.origin().ascii_serialization() == *origin {
                    return true;
                }
            }
            matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "tauri.localhost"))
        }
        _ => false,
    }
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
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .setup(|app| {
            let server_origin: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
            app.manage(SidecarState {
                child: Mutex::new(None),
            });

            let nav_handle = app.handle().clone();
            let nav_origin = Arc::clone(&server_origin);
            let new_win_handle = app.handle().clone();
            let new_win_origin = Arc::clone(&server_origin);

            let mut builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("Localboard")
                .inner_size(1440.0, 900.0)
                .min_inner_size(960.0, 600.0)
                .initialization_script(DESKTOP_INIT_SCRIPT)
                .on_navigation(move |url| {
                    let allowed = nav_origin.lock().ok().and_then(|g| g.clone());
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
            if let Ok(instance) = std::env::var("LOCALBOARD_INSTANCE") {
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
                                        let _ = ready_window.navigate(parsed);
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
        .expect("error while building Localboard desktop");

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
