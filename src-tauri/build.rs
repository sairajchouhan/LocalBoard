fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new()
            // The page (served from the local server, a remote origin to Tauri) invokes these Rust commands.
            .app_manifest(tauri_build::AppManifest::new().commands(&[
                "desktop_notify",
                "desktop_update_status",
                "desktop_check_update",
                "desktop_install_update",
            ])),
    )
    .expect("failed to run tauri-build");
}
