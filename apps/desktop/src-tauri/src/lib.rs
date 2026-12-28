mod config;
mod hotkey;
mod stick_style;
mod wallpaper;

use config::{load_config, save_config, AdaptiveColorMode, DesktopConfig, WindowBounds};
use std::sync::Mutex;
use std::time::Duration;
use stick_style::build_stick_eval_script;
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, PhysicalPosition, PhysicalSize, Position, Size, WindowEvent, Wry,
};
use wallpaper::{sample_desktop_background, BackgroundSample};

struct TrayMenuHandles {
    stick_item: CheckMenuItem<Wry>,
    op_100: CheckMenuItem<Wry>,
    op_85: CheckMenuItem<Wry>,
    op_68: CheckMenuItem<Wry>,
    op_45: CheckMenuItem<Wry>,
    color_auto: CheckMenuItem<Wry>,
    color_dark: CheckMenuItem<Wry>,
    color_light: CheckMenuItem<Wry>,
}

struct DesktopState {
    config: Mutex<DesktopConfig>,
    last_sample: Mutex<BackgroundSample>,
    hotkey_label: Mutex<&'static str>,
    tray_handles: Mutex<Option<TrayMenuHandles>>,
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
            let _ = window.set_always_on_bottom(true);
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
                }
                save_config(app, &cfg);
            }

            let _ = window.unminimize();
            let _ = window.set_decorations(false);
            let _ = window.set_resizable(false);
            let _ = window.set_shadow(false);
            let _ = window.set_skip_taskbar(true);
            let _ = window.set_always_on_bottom(true);
            let _ = window.show();
        } else {
            let _ = window.set_always_on_bottom(false);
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
    }

    sync_tray_checkmarks(app, &cfg);
    inject_current_style(app);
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
    }
    if cfg.stick_mode {
        inject_current_style(app);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(DesktopState {
            config: Mutex::new(DesktopConfig::default()),
            last_sample: Mutex::new(BackgroundSample::fallback_dark()),
            hotkey_label: Mutex::new("Ctrl+Alt+D"),
            tray_handles: Mutex::new(None),
        })
        .on_page_load(|window, _payload| {
            let app = window.app_handle();
            inject_current_style(app);
        })
        .setup(|app| {
            let app_handle = app.handle().clone();
            let loaded_cfg = load_config(&app_handle);
            {
                let state = app.state::<DesktopState>();
                if let Ok(mut guard) = state.config.lock() {
                    *guard = loaded_cfg.clone();
                };
            }

            // Optional custom server URL override from desktop-config.json
            if let Some(custom_url) = loaded_cfg.server_url.as_deref() {
                if let Ok(parsed) = custom_url.parse() {
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.navigate(parsed);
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
            if let Ok(mut guard) = app.state::<DesktopState>().hotkey_label.lock() {
                *guard = registered_hotkey;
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

            // Opacity submenu (Opaque -> Ultra Translucent)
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

            // Adaptive background color submenu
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
            let settings_item =
                MenuItem::with_id(app, "open_settings", "账号与服务器设置", true, None::<&str>)?;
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
                    &settings_item,
                    &reload_item,
                    &quit_item,
                ],
            )?;

            if let Ok(mut guard) = app.state::<DesktopState>().tray_handles.lock() {
                *guard = Some(TrayMenuHandles {
                    stick_item,
                    op_100,
                    op_85,
                    op_68,
                    op_45,
                    color_auto,
                    color_dark,
                    color_light,
                });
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
                        }
                        inject_current_style(&handle);
                    }
                });
            });

            Ok(())
        })
        .on_window_event(|window, event| match event {
            // Clicking X hides window to the Windows system tray so reminder notifications keep running
            WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                let _ = window.hide();
            }
            // Keep pinned at bottom Z-order when user interacts with tasks in Stick mode
            WindowEvent::Focused(true) => {
                let is_stick = window
                    .app_handle()
                    .state::<DesktopState>()
                    .config
                    .lock()
                    .map(|c| c.stick_mode)
                    .unwrap_or(false);
                if is_stick {
                    let _ = window.set_always_on_bottom(true);
                }
            }
            _ => {}
        })
        .run(tauri::generate_context!())
        .expect("error while running ms-todo-clone desktop application");
}
