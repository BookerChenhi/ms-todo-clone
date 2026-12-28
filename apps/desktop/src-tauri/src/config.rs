use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf};
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowBounds {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AdaptiveColorMode {
    /// Automatically sample desktop wallpaper pixels behind the window
    Auto,
    /// Force light text optimized for dark desktop backgrounds
    DarkBg,
    /// Force dark text optimized for light desktop backgrounds
    LightBg,
}

impl Default for AdaptiveColorMode {
    fn default() -> Self {
        Self::Auto
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopConfig {
    /// Whether the window is currently stuck/pinned to the desktop background
    #[serde(default)]
    pub stick_mode: bool,
    /// Opacity preset in stick mode: 100 (opaque), 85, 68 (default), 45 (ultra-translucent)
    #[serde(default = "default_opacity")]
    pub stick_opacity: u8,
    /// Adaptive text/scrim mode: auto (sample wallpaper), dark_bg, or light_bg
    #[serde(default)]
    pub color_mode: AdaptiveColorMode,
    /// Remembered window position & size while stuck to desktop
    #[serde(default)]
    pub stick_bounds: Option<WindowBounds>,
    /// Optional custom web server URL (e.g. self-hosted Ubuntu 24.04 HTTPS domain)
    #[serde(default)]
    pub server_url: Option<String>,
}

fn default_opacity() -> u8 {
    68
}

impl Default for DesktopConfig {
    fn default() -> Self {
        Self {
            stick_mode: false,
            stick_opacity: default_opacity(),
            color_mode: AdaptiveColorMode::Auto,
            stick_bounds: None,
            server_url: None,
        }
    }
}

pub fn config_file_path(app: &AppHandle) -> Option<PathBuf> {
    let dir = app.path().app_data_dir().ok()?;
    let _ = fs::create_dir_all(&dir);
    Some(dir.join("desktop-config.json"))
}

pub fn load_config(app: &AppHandle) -> DesktopConfig {
    let Some(path) = config_file_path(app) else {
        return DesktopConfig::default();
    };
    let Ok(raw) = fs::read_to_string(&path) else {
        return DesktopConfig::default();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

pub fn save_config(app: &AppHandle, cfg: &DesktopConfig) {
    let Some(path) = config_file_path(app) else {
        return;
    };
    if let Ok(json) = serde_json::to_string_pretty(cfg) {
        let _ = fs::write(path, json);
    }
}
