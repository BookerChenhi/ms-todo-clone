fn main() {
    let attributes = tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "get_desktop_state",
            "toggle_stick_mode_cmd",
            "set_stick_opacity_cmd",
            "set_color_mode_cmd",
            "resample_wallpaper_cmd",
            "send_native_notification_cmd",
            "check_for_updates_cmd",
            "install_update_cmd",
            "ai_chat_proxy_cmd",
            "ai_transcribe_proxy_cmd",
            "ai_search_proxy_cmd",
        ]),
    );
    tauri_build::try_build(attributes).expect("failed to run tauri-build");
}

