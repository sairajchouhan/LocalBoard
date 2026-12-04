fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new()
            // The page (served from the local server, a remote origin to Tauri) asks Rust for native notifications.
            .app_manifest(tauri_build::AppManifest::new().commands(&["desktop_notify"])),
    )
    .expect("failed to run tauri-build");
}
