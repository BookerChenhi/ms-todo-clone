mod ai_proxy;
mod config;
mod desktop_pin;
mod hotkey;
mod notify;
mod stick_style;
mod updater;
mod wallpaper;

use config::{load_config, save_config, AdaptiveColorMode, DesktopConfig, WindowBounds};
use desktop_pin::{release_stick_window, start_show_desktop_guard, sync_stick_window_z_order};
use notify::send_windows_toast;
use serde::Serialize;
use std::sync::Mutex;
use std::time::Duration;
use stick_style::build_stick_eval_script;
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, PhysicalPosition, PhysicalSize, Position, Size, WindowEvent, Wry,
};
use updater::{
    check_latest_release, current_version, download_and_launch_installer, is_local_edition,
    DesktopUpdateInfo,
};
use wallpaper::{sample_desktop_background, BackgroundSample};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopStatePayload {
    pub is_desktop: bool,
    pub version: String,
    pub edition: &'static str,
    pub stick_mode: bool,
    pub stick_opacity: u8,
    pub color_mode: AdaptiveColorMode,
    pub hotkey_label: &'static str,
    pub update_info: Option<DesktopUpdateInfo>,
}

struct TrayMenuHandles {
    stick_item: CheckMenuItem<Wry>,
    op_100: CheckMenuItem<Wry>,
    op_85: CheckMenuItem<Wry>,
    op_68: CheckMenuItem<Wry>,
    op_45: CheckMenuItem<Wry>,
    color_auto: CheckMenuItem<Wry>,
    color_dark: CheckMenuItem<Wry>,
    color_light: CheckMenuItem<Wry>,
    update_item: MenuItem<Wry>,
}

struct DesktopState {
    config: Mutex<DesktopConfig>,
    last_sample: Mutex<BackgroundSample>,
    hotkey_label: Mutex<&'static str>,
    update_info: Mutex<Option<DesktopUpdateInfo>>,
    tray_handles: Mutex<Option<TrayMenuHandles>>,
}

fn build_state_payload(app: &AppHandle) -> DesktopStatePayload {
    let state = app.state::<DesktopState>();
    let cfg = state
        .config
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default();
    let hotkey_label = state
        .hotkey_label
        .lock()
        .map(|g| *g)
        .unwrap_or("Ctrl+Alt+D");
    let update_info = state
        .update_info
        .lock()
        .map(|g| g.clone())
        .unwrap_or(None);

    DesktopStatePayload {
        is_desktop: true,
        version: current_version().to_string(),
        edition: if is_local_edition() { "local" } else { "cloud" },
        stick_mode: cfg.stick_mode,
        stick_opacity: cfg.stick_opacity,
        color_mode: cfg.color_mode,
        hotkey_label,
        update_info,
    }
}

fn broadcast_state_to_webview(app: &AppHandle) {
    let payload = build_state_payload(app);
    if let Ok(json) = serde_json::to_string(&payload) {
        if let Some(window) = app.get_webview_window("main") {
            let js = format!(
                "window.dispatchEvent(new CustomEvent('ms-todo-desktop-state', {{ detail: {json} }}));"
            );
            let _ = window.eval(&js);
        }
    }
}

#[cfg(target_os = "windows")]
fn main_window_raw_hwnd(window: &tauri::WebviewWindow) -> isize {
    window.hwnd().map(|h| h.0 as isize).unwrap_or(0)
}

#[cfg(not(target_os = "windows"))]
fn main_window_raw_hwnd(_window: &tauri::WebviewWindow) -> isize {
    0
}

fn sync_stick_z_for_app(app: &AppHandle) {
    let is_stick = app
        .state::<DesktopState>()
        .config
        .lock()
        .map(|c| c.stick_mode)
        .unwrap_or(false);
    if !is_stick {
        return;
    }
    if let Some(window) = app.get_webview_window("main") {
        let hwnd = main_window_raw_hwnd(&window);
        sync_stick_window_z_order(hwnd);
    }
}

fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let is_stick = app
            .state::<DesktopState>()
            .config
            .lock()
            .map(|c| c.stick_mode)
            .unwrap_or(false);
        let _ = window.unminimize();
        let _ = window.show();
        if is_stick {
            let _ = window.set_always_on_bottom(false);
            let hwnd = main_window_raw_hwnd(&window);
            sync_stick_window_z_order(hwnd);
        } else {
            let _ = window.set_focus();
        }
    }
}

fn sync_tray_checkmarks(app: &AppHandle, cfg: &DesktopConfig) {
    let state = app.state::<DesktopState>();
    let Ok(guard) = state.tray_handles.lock() else {
        return;
    };
    let Some(handles) = guard.as_ref() else {
        return;
    };
    let _ = handles.stick_item.set_checked(cfg.stick_mode);
    let _ = handles.op_100.set_checked(cfg.stick_opacity >= 98);
    let _ = handles
        .op_85
        .set_checked(cfg.stick_opacity >= 78 && cfg.stick_opacity < 98);
    let _ = handles
        .op_68
        .set_checked(cfg.stick_opacity >= 56 && cfg.stick_opacity < 78);
    let _ = handles.op_45.set_checked(cfg.stick_opacity < 56);
    let _ = handles
        .color_auto
        .set_checked(cfg.color_mode == AdaptiveColorMode::Auto);
    let _ = handles
        .color_dark
        .set_checked(cfg.color_mode == AdaptiveColorMode::DarkBg);
    let _ = handles
        .color_light
        .set_checked(cfg.color_mode == AdaptiveColorMode::LightBg);
}

fn sample_for_window(app: &AppHandle, cfg: &DesktopConfig) -> BackgroundSample {
    match cfg.color_mode {
        AdaptiveColorMode::DarkBg => BackgroundSample::forced_dark_bg(),
        AdaptiveColorMode::LightBg => BackgroundSample::forced_light_bg(),
        AdaptiveColorMode::Auto => {
            if let Some(window) = app.get_webview_window("main") {
                let pos = window.outer_position().ok();
                let size = window.outer_size().ok();
                let (x, y) = pos.map(|p| (p.x, p.y)).unwrap_or((120, 80));
                let (w, h) = size.map(|s| (s.width, s.height)).unwrap_or((1180, 760));
                sample_desktop_background(x, y, w, h)
            } else {
                BackgroundSample::fallback_dark()
            }
        }
    }
}

fn inject_current_style(app: &AppHandle) {
    let state = app.state::<DesktopState>();
    let cfg = match state.config.lock() {
        Ok(g) => g.clone(),
        Err(_) => return,
    };
    let sample = match state.last_sample.lock() {
        Ok(g) => g.clone(),
        Err(_) => BackgroundSample::fallback_dark(),
    };
    let hotkey_label = state
        .hotkey_label
        .lock()
        .map(|g| *g)
        .unwrap_or("Ctrl+Alt+D");

    if let Some(window) = app.get_webview_window("main") {
        let script = build_stick_eval_script(&cfg, &sample, hotkey_label);
        let _ = window.eval(&script);
    }
}

fn apply_desktop_mode(app: &AppHandle, restore_saved_bounds: bool) {
    let state = app.state::<DesktopState>();
    let mut cfg = match state.config.lock() {
        Ok(g) => g.clone(),
        Err(_) => return,
    };

    if let Some(window) = app.get_webview_window("main") {
        if cfg.stick_mode {
            if restore_saved_bounds {
                if let Some(bounds) = &cfg.stick_bounds {
                    let _ = window.set_position(Position::Physical(PhysicalPosition::new(
                        bounds.x, bounds.y,
                    )));
                    let _ = window.set_size(Size::Physical(PhysicalSize::new(
                        bounds.width.max(340),
                        bounds.height.max(360),
                    )));
                }
            } else if let (Ok(pos), Ok(size)) = (window.outer_position(), window.outer_size()) {
                cfg.stick_bounds = Some(WindowBounds {
                    x: pos.x,
                    y: pos.y,
                    width: size.width,
                    height: size.height,
                });
                if let Ok(mut guard) = state.config.lock() {
                    *guard = cfg.clone();
                };
                save_config(app, &cfg);
            }

            let _ = window.unminimize();
            let _ = window.set_always_on_bottom(false);
            let _ = window.set_minimizable(false);
            let _ = window.set_decorations(false);
            let _ = window.set_resizable(false);
            let _ = window.set_shadow(false);
            let _ = window.set_skip_taskbar(true);
            let _ = window.show();
            let hwnd = main_window_raw_hwnd(&window);
            sync_stick_window_z_order(hwnd);
        } else {
            let hwnd = main_window_raw_hwnd(&window);
            release_stick_window(hwnd);
            let _ = window.set_always_on_bottom(false);
            let _ = window.set_minimizable(true);
            let _ = window.set_skip_taskbar(false);
            let _ = window.set_shadow(true);
            let _ = window.set_decorations(true);
            let _ = window.set_resizable(true);
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
    }

    let sample = sample_for_window(app, &cfg);
    if let Ok(mut guard) = state.last_sample.lock() {
        *guard = sample;
    };

    sync_tray_checkmarks(app, &cfg);
    inject_current_style(app);
    broadcast_state_to_webview(app);
}

fn toggle_stick_mode(app: &AppHandle) {
    let state = app.state::<DesktopState>();
    let next_cfg = {
        let Ok(mut guard) = state.config.lock() else {
            return;
        };
        guard.stick_mode = !guard.stick_mode;
        guard.clone()
    };
    save_config(app, &next_cfg);
    apply_desktop_mode(app, false);
}

fn set_stick_opacity(app: &AppHandle, opacity: u8) {
    let state = app.state::<DesktopState>();
    let next_cfg = {
        let Ok(mut guard) = state.config.lock() else {
            return;
        };
        guard.stick_opacity = opacity;
        guard.stick_mode = true;
        guard.clone()
    };
    save_config(app, &next_cfg);
    apply_desktop_mode(app, false);
}

fn set_color_mode(app: &AppHandle, mode: AdaptiveColorMode) {
    let state = app.state::<DesktopState>();
    let next_cfg = {
        let Ok(mut guard) = state.config.lock() else {
            return;
        };
        guard.color_mode = mode;
        guard.clone()
    };
    save_config(app, &next_cfg);
    apply_desktop_mode(app, false);
}

fn resample_wallpaper_now(app: &AppHandle) {
    let state = app.state::<DesktopState>();
    let cfg = match state.config.lock() {
        Ok(g) => g.clone(),
        Err(_) => return,
    };
    let sample = sample_for_window(app, &cfg);
    if let Ok(mut guard) = state.last_sample.lock() {
        *guard = sample;
    };
    if cfg.stick_mode {
        inject_current_style(app);
    }
    broadcast_state_to_webview(app);
}

fn run_update_check_and_notify(app: &AppHandle, notify_if_available: bool) -> Result<DesktopUpdateInfo, String> {
    let info = check_latest_release()?;
    {
        let state = app.state::<DesktopState>();
        if let Ok(mut guard) = state.update_info.lock() {
            *guard = Some(info.clone());
        };
        if info.has_update {
            if let Ok(guard) = state.tray_handles.lock() {
                if let Some(handles) = guard.as_ref() {
                    let _ = handles
                        .update_item
                        .set_text(format!("⬇️ 发现新版本 v{}（点击自动更新）", info.latest_version));
                }
            };
        }
    }
    broadcast_state_to_webview(app);
    if notify_if_available && info.has_update {
        let _ = send_windows_toast(
            &format!("To Do 发现新版本 v{}", info.latest_version),
            "打开「账号与设置」或右键托盘图标即可一键自动更新",
        );
    }
    Ok(info)
}

// --- Tauri IPC Commands exposed cleanly to WebView (both Local & Remote HTTPS origins) ---

#[tauri::command]
fn get_desktop_state(app: AppHandle) -> DesktopStatePayload {
    build_state_payload(&app)
}

#[tauri::command]
fn toggle_stick_mode_cmd(app: AppHandle) -> DesktopStatePayload {
    toggle_stick_mode(&app);
    build_state_payload(&app)
}

#[tauri::command]
fn set_stick_opacity_cmd(app: AppHandle, opacity: u8) -> DesktopStatePayload {
    set_stick_opacity(&app, opacity);
    build_state_payload(&app)
}

#[tauri::command]
fn set_color_mode_cmd(app: AppHandle, mode: AdaptiveColorMode) -> DesktopStatePayload {
    set_color_mode(&app, mode);
    build_state_payload(&app)
}

#[tauri::command]
fn resample_wallpaper_cmd(app: AppHandle) -> DesktopStatePayload {
    resample_wallpaper_now(&app);
    build_state_payload(&app)
}

#[tauri::command]
fn send_native_notification_cmd(title: String, body: String) -> Result<(), String> {
    send_windows_toast(&title, &body)
}

#[tauri::command]
async fn check_for_updates_cmd(app: AppHandle) -> Result<DesktopUpdateInfo, String> {
    tauri::async_runtime::spawn_blocking(move || run_update_check_and_notify(&app, false))
        .await
        .map_err(|e| format!("检查更新任务异常: {e}"))?
}

#[tauri::command]
async fn install_update_cmd(
    app: AppHandle,
    download_url: String,
    expected_sha256: Option<String>,
) -> Result<(), String> {
    let result = tauri::async_runtime::spawn_blocking(move || {
        download_and_launch_installer(&download_url, expected_sha256.as_deref())
    })
    .await
    .map_err(|e| format!("更新任务异常: {e}"))?;

    result?;
    // Exit current process so the NSIS installer can cleanly overwrite and relaunch
    app.exit(0);
    Ok(())
}

#[tauri::command]
async fn ai_chat_proxy_cmd(
    base_url: String,
    api_key: String,
    payload_json: String,
    timeout_ms: Option<u64>,
) -> Result<String, String> {
    let timeout = timeout_ms.unwrap_or(25_000);
    tauri::async_runtime::spawn_blocking(move || {
        ai_proxy::send_ai_chat_request(&base_url, &api_key, &payload_json, timeout)
    })
    .await
    .map_err(|e| format!("AI 请求任务异常: {e}"))?
}

#[tauri::command]
async fn ai_transcribe_proxy_cmd(
    provider: Option<String>,
    base_url: String,
    api_key: String,
    model: String,
    audio_base64: String,
    mime_type: String,
    file_name: String,
    language: Option<String>,
    timeout_ms: Option<u64>,
) -> Result<String, String> {
    let timeout = timeout_ms.unwrap_or(30_000);
    let prov = provider.unwrap_or_else(|| "openai_compatible".to_string());
    tauri::async_runtime::spawn_blocking(move || {
        ai_proxy::send_ai_transcribe_request(
            &prov,
            &base_url,
            &api_key,
            &model,
            &audio_base64,
            &mime_type,
            &file_name,
            language.as_deref(),
            timeout,
        )
    })
    .await
    .map_err(|e| format!("语音转写任务异常: {e}"))?
}

#[tauri::command]
async fn ai_search_proxy_cmd(
    base_url: String,
    api_key: String,
    payload_json: String,
    timeout_ms: Option<u64>,
) -> Result<String, String> {
    let timeout = timeout_ms.unwrap_or(20_000);
    tauri::async_runtime::spawn_blocking(move || {
        ai_proxy::send_tavily_search_request(&base_url, &api_key, &payload_json, timeout)
    })
    .await
    .map_err(|e| format!("Tavily 搜索任务异常: {e}"))?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(DesktopState {
            config: Mutex::new(DesktopConfig::default()),
            last_sample: Mutex::new(BackgroundSample::fallback_dark()),
            hotkey_label: Mutex::new("Ctrl+Alt+D"),
            update_info: Mutex::new(None),
            tray_handles: Mutex::new(None),
        })
        .invoke_handler(tauri::generate_handler![
            get_desktop_state,
            toggle_stick_mode_cmd,
            set_stick_opacity_cmd,
            set_color_mode_cmd,
            resample_wallpaper_cmd,
            send_native_notification_cmd,
            check_for_updates_cmd,
            install_update_cmd,
            ai_chat_proxy_cmd,
            ai_transcribe_proxy_cmd,
            ai_search_proxy_cmd,
        ])
        .on_page_load(|window, _payload| {
            let app = window.app_handle();
            inject_current_style(app);
            broadcast_state_to_webview(app);
        })
        .setup(|app| {
            notify::init_windows_aumid();
            let app_handle = app.handle().clone();
            let loaded_cfg = load_config(&app_handle);
            {
                let state = app.state::<DesktopState>();
                if let Ok(mut guard) = state.config.lock() {
                    *guard = loaded_cfg.clone();
                };
            }

            // Optional custom server URL override from desktop-config.json (Cloud edition only)
            if !is_local_edition() {
                if let Some(custom_url) = loaded_cfg.server_url.as_deref() {
                    if let Ok(parsed) = custom_url.parse() {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.navigate(parsed);
                        }
                    }
                }
            }

            // Register native Win32 global hotkey (Ctrl+Alt+D) to toggle Desktop Stick mode anywhere
            let hotkey_app = app_handle.clone();
            let registered_hotkey = hotkey::start_global_hotkey_listener(move || {
                let handle = hotkey_app.clone();
                let _ = hotkey_app.run_on_main_thread(move || {
                    toggle_stick_mode(&handle);
                });
            });
            {
                let state = app.state::<DesktopState>();
                if let Ok(mut guard) = state.hotkey_label.lock() {
                    *guard = registered_hotkey;
                };
            }

            let stick_label = if registered_hotkey.is_empty() {
                "📌 桌面贴纸模式（锁定到桌面背景）".to_string()
            } else {
                format!("📌 桌面贴纸模式（锁定背景 · {}）", registered_hotkey)
            };

            let show_item = MenuItem::with_id(app, "show", "打开 To Do 主窗口", true, None::<&str>)?;
            let sep1 = PredefinedMenuItem::separator(app)?;
            let stick_item = CheckMenuItem::with_id(
                app,
                "toggle_stick",
                &stick_label,
                true,
                loaded_cfg.stick_mode,
                None::<&str>,
            )?;

            let op_100 = CheckMenuItem::with_id(
                app,
                "opacity_100",
                "不透明贴桌（100%）",
                true,
                loaded_cfg.stick_opacity >= 98,
                None::<&str>,
            )?;
            let op_85 = CheckMenuItem::with_id(
                app,
                "opacity_85",
                "轻透磨砂（85%）",
                true,
                loaded_cfg.stick_opacity >= 78 && loaded_cfg.stick_opacity < 98,
                None::<&str>,
            )?;
            let op_68 = CheckMenuItem::with_id(
                app,
                "opacity_68",
                "半透明贴纸（68%，推荐）",
                true,
                loaded_cfg.stick_opacity >= 56 && loaded_cfg.stick_opacity < 78,
                None::<&str>,
            )?;
            let op_45 = CheckMenuItem::with_id(
                app,
                "opacity_45",
                "极简高透（45%）",
                true,
                loaded_cfg.stick_opacity < 56,
                None::<&str>,
            )?;
            let opacity_submenu = Submenu::with_items(
                app,
                "贴桌透明度",
                true,
                &[&op_100, &op_85, &op_68, &op_45],
            )?;

            let color_auto = CheckMenuItem::with_id(
                app,
                "color_auto",
                "自动识别壁纸亮暗（推荐）",
                true,
                loaded_cfg.color_mode == AdaptiveColorMode::Auto,
                None::<&str>,
            )?;
            let color_dark = CheckMenuItem::with_id(
                app,
                "color_dark",
                "浅色文字（适配深色壁纸）",
                true,
                loaded_cfg.color_mode == AdaptiveColorMode::DarkBg,
                None::<&str>,
            )?;
            let color_light = CheckMenuItem::with_id(
                app,
                "color_light",
                "深色文字（适配浅色壁纸）",
                true,
                loaded_cfg.color_mode == AdaptiveColorMode::LightBg,
                None::<&str>,
            )?;
            let resample_item = MenuItem::with_id(
                app,
                "resample_wallpaper",
                "立即重新识别桌面背景色",
                true,
                None::<&str>,
            )?;
            let color_submenu = Submenu::with_items(
                app,
                "自适应背景文字颜色",
                true,
                &[&color_auto, &color_dark, &color_light, &resample_item],
            )?;

            let sep2 = PredefinedMenuItem::separator(app)?;
            let update_item = MenuItem::with_id(
                app,
                "check_update",
                &format!("检查更新（当前 v{}）", current_version()),
                true,
                None::<&str>,
            )?;
            let settings_item =
                MenuItem::with_id(app, "open_settings", "账号与系统设置", true, None::<&str>)?;
            let reload_item = MenuItem::with_id(app, "reload", "刷新页面", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "完全退出", true, None::<&str>)?;

            let menu = Menu::with_items(
                app,
                &[
                    &show_item,
                    &sep1,
                    &stick_item,
                    &opacity_submenu,
                    &color_submenu,
                    &sep2,
                    &update_item,
                    &settings_item,
                    &reload_item,
                    &quit_item,
                ],
            )?;

            {
                let state = app.state::<DesktopState>();
                if let Ok(mut guard) = state.tray_handles.lock() {
                    *guard = Some(TrayMenuHandles {
                        stick_item,
                        op_100,
                        op_85,
                        op_68,
                        op_45,
                        color_auto,
                        color_dark,
                        color_light,
                        update_item,
                    });
                };
            }

            let tooltip = if registered_hotkey.is_empty() {
                "To Do — 右键切换桌面贴纸模式".to_string()
            } else {
                format!("To Do — {} 切换桌面贴纸模式", registered_hotkey)
            };

            let mut tray_builder = TrayIconBuilder::with_id("main-tray")
                .menu(&menu)
                .tooltip(&tooltip)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => show_main_window(app),
                    "toggle_stick" => toggle_stick_mode(app),
                    "opacity_100" => set_stick_opacity(app, 100),
                    "opacity_85" => set_stick_opacity(app, 85),
                    "opacity_68" => set_stick_opacity(app, 68),
                    "opacity_45" => set_stick_opacity(app, 45),
                    "color_auto" => set_color_mode(app, AdaptiveColorMode::Auto),
                    "color_dark" => set_color_mode(app, AdaptiveColorMode::DarkBg),
                    "color_light" => set_color_mode(app, AdaptiveColorMode::LightBg),
                    "resample_wallpaper" => resample_wallpaper_now(app),
                    "check_update" => {
                        let handle = app.clone();
                        let existing_update = handle
                            .state::<DesktopState>()
                            .update_info
                            .lock()
                            .ok()
                            .and_then(|g| g.clone());

                        if let Some(info) = existing_update.filter(|i| i.has_update && i.download_url.is_some()) {
                            let url = info.download_url.unwrap();
                            let sha = info.expected_sha256;
                            std::thread::spawn(move || {
                                let _ = send_windows_toast(
                                    &format!("正在下载 To Do v{}", info.latest_version),
                                    "下载并校验完成后将自动启动更新程序…",
                                );
                                match download_and_launch_installer(&url, sha.as_deref()) {
                                    Ok(()) => handle.exit(0),
                                    Err(err) => {
                                        let _ = send_windows_toast("自动更新失败", &err);
                                    }
                                }
                            });
                        } else {
                            std::thread::spawn(move || match run_update_check_and_notify(&handle, false) {
                                Ok(info) if info.has_update => {
                                    let _ = send_windows_toast(
                                        &format!("发现新版本 v{}", info.latest_version),
                                        "再次点击托盘更新或在「账号与设置」中点击一键自动更新",
                                    );
                                }
                                Ok(info) => {
                                    let _ = send_windows_toast(
                                        "To Do 已是最新版本",
                                        &format!("当前版本 v{} 已是最新", info.current_version),
                                    );
                                }
                                Err(err) => {
                                    let _ = send_windows_toast("检查更新失败", &err);
                                }
                            });
                        }
                    }
                    "open_settings" => {
                        show_main_window(app);
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.eval(
                                "document.getElementById('btn-sync-settings')?.click();",
                            );
                        }
                    }
                    "reload" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.eval("window.location.reload()");
                        }
                    }
                    "quit" => {
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main_window(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            tray_builder.build(app)?;

            // Apply persisted stick mode state on startup
            if loaded_cfg.stick_mode {
                apply_desktop_mode(&app_handle, true);
            }

            // Real-time Win32 hook for Win+D / bottom-right "Show Desktop" / app switches (<5ms response)
            let hook_app = app_handle.clone();
            start_show_desktop_guard(move |is_shell_or_minimize| {
                let is_stick = hook_app
                    .state::<DesktopState>()
                    .config
                    .lock()
                    .map(|c| c.stick_mode)
                    .unwrap_or(false);
                if !is_stick {
                    return;
                }
                let h1 = hook_app.clone();
                let _ = hook_app.run_on_main_thread(move || {
                    sync_stick_z_for_app(&h1);
                });
                if is_shell_or_minimize {
                    // Follow-up passes to outlast Windows 11 Show Desktop / Win+D animation frames
                    let h2 = hook_app.clone();
                    std::thread::spawn(move || {
                        for delay_ms in [70u64, 180u64] {
                            std::thread::sleep(Duration::from_millis(delay_ms));
                            let h = h2.clone();
                            let _ = h2.run_on_main_thread(move || {
                                sync_stick_z_for_app(&h);
                            });
                        }
                    });
                }
            });

            // Lightweight 300ms Stick Mode visibility safety guard (recovers even if Win11 24H2 skips WinEvent)
            let guard_app = app_handle.clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(Duration::from_millis(300));
                let is_stick = guard_app
                    .state::<DesktopState>()
                    .config
                    .lock()
                    .map(|c| c.stick_mode)
                    .unwrap_or(false);
                if !is_stick {
                    continue;
                }
                let h = guard_app.clone();
                let _ = guard_app.run_on_main_thread(move || {
                    sync_stick_z_for_app(&h);
                });
            });

            // Silent background auto-update check 6 seconds after launch
            let update_app = app_handle.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(6));
                let _ = run_update_check_and_notify(&update_app, true);
            });

            // Light wallpaper auto-adaptation poller (handles Windows wallpaper slideshows / Spotlight)
            let poll_app = app_handle.clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(Duration::from_secs(12));
                let should_poll = poll_app
                    .state::<DesktopState>()
                    .config
                    .lock()
                    .map(|c| c.stick_mode && c.color_mode == AdaptiveColorMode::Auto)
                    .unwrap_or(false);
                if !should_poll {
                    continue;
                }
                let handle = poll_app.clone();
                let _ = poll_app.run_on_main_thread(move || {
                    let state = handle.state::<DesktopState>();
                    let cfg = match state.config.lock() {
                        Ok(g) => g.clone(),
                        Err(_) => return,
                    };
                    if !cfg.stick_mode || cfg.color_mode != AdaptiveColorMode::Auto {
                        return;
                    }
                    let next = sample_for_window(&handle, &cfg);
                    let changed = state
                        .last_sample
                        .lock()
                        .map(|prev| {
                            prev.is_dark_bg != next.is_dark_bg
                                || prev.is_busy != next.is_busy
                                || (prev.r as i16 - next.r as i16).abs() > 14
                                || (prev.g as i16 - next.g as i16).abs() > 14
                                || (prev.b as i16 - next.b as i16).abs() > 14
                        })
                        .unwrap_or(true);
                    if changed {
                        if let Ok(mut guard) = state.last_sample.lock() {
                            *guard = next;
                        };
                        inject_current_style(&handle);
                    }
                });
            });

            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                let _ = window.hide();
            }
            WindowEvent::Focused(true) => {
                sync_stick_z_for_app(window.app_handle());
            }
            _ => {}
        })
        .run(tauri::generate_context!())
        .expect("error while running ms-todo-clone desktop application");
}

#[cfg(test)]
mod tests {
    use tauri::ipc::Origin;

    const ALL_CUSTOM_COMMANDS: &[&str] = &[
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
    ];

    #[test]
    fn acl_allows_all_custom_commands_on_local_and_remote_origins() {
        let mut context: tauri::Context<tauri::Wry> = tauri::generate_context!();
        let authority = context.runtime_authority_mut();

        let remote_urls = [
            "https://my-ms-todo.pages.dev/",
            "https://my-ms-todo.pages.dev/index.html",
            "https://todo.example.com/",
            "http://localhost:3000/",
            "http://127.0.0.1:8788/",
            "http://192.168.1.100:3000/",
        ];

        for cmd in ALL_CUSTOM_COMMANDS {
            assert!(
                authority
                    .resolve_access(cmd, "main", "main", &Origin::Local)
                    .is_some(),
                "Command `{cmd}` MUST be allowed on Origin::Local"
            );

            for raw_url in remote_urls {
                let url = tauri::Url::parse(raw_url).expect("valid url");
                let origin = Origin::Remote { url };
                assert!(
                    authority
                        .resolve_access(cmd, "main", "main", &origin)
                        .is_some(),
                    "Command `{cmd}` MUST be allowed on remote origin `{raw_url}`"
                );
            }
        }
    }
}

