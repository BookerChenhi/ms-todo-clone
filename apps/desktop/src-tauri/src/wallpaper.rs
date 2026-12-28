use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundSample {
    pub r: u8,
    pub g: u8,
    pub b: u8,
    /// Relative perceptual luminance in 0.0..=1.0
    pub luma: f32,
    /// Standard deviation of pixel luminance across sampled region (high = busy wallpaper)
    pub luma_std_dev: f32,
    pub is_dark_bg: bool,
    pub is_busy: bool,
    pub source: &'static str,
}

impl BackgroundSample {
    pub fn fallback_dark() -> Self {
        Self {
            r: 28,
            g: 36,
            b: 54,
            luma: 0.14,
            luma_std_dev: 0.05,
            is_dark_bg: true,
            is_busy: false,
            source: "fallback",
        }
    }

    pub fn forced_dark_bg() -> Self {
        Self {
            r: 22,
            g: 28,
            b: 40,
            luma: 0.11,
            luma_std_dev: 0.06,
            is_dark_bg: true,
            is_busy: false,
            source: "manual_dark_bg",
        }
    }

    pub fn forced_light_bg() -> Self {
        Self {
            r: 236,
            g: 240,
            b: 246,
            luma: 0.94,
            luma_std_dev: 0.04,
            is_dark_bg: false,
            is_busy: false,
            source: "manual_light_bg",
        }
    }
}

/// Samples the actual desktop wallpaper pixels (or solid desktop color) behind the given window rectangle.
#[cfg(target_os = "windows")]
pub fn sample_desktop_background(
    win_x: i32,
    win_y: i32,
    win_w: u32,
    win_h: u32,
) -> BackgroundSample {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;
    use std::path::PathBuf;
    use windows_sys::Win32::Graphics::Gdi::{GetSysColor, COLOR_DESKTOP};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetSystemMetrics, SystemParametersInfoW, SM_CXSCREEN, SM_CYSCREEN, SPI_GETDESKWALLPAPER,
    };

    let (screen_w, screen_h) = unsafe {
        (
            GetSystemMetrics(SM_CXSCREEN).max(1) as f32,
            GetSystemMetrics(SM_CYSCREEN).max(1) as f32,
        )
    };

    // 1. Try reading Windows current wallpaper image (TranscodedWallpaper or actual image path)
    let mut path_buf = vec![0u16; 520];
    let ok = unsafe {
        SystemParametersInfoW(
            SPI_GETDESKWALLPAPER,
            path_buf.len() as u32,
            path_buf.as_mut_ptr() as *mut core::ffi::c_void,
            0,
        )
    };

    if ok != 0 {
        let len = path_buf.iter().position(|&c| c == 0).unwrap_or(path_buf.len());
        if len > 0 {
            let os_str = OsString::from_wide(&path_buf[..len]);
            let wallpaper_path = PathBuf::from(os_str);
            if let Some(sample) =
                sample_wallpaper_image(&wallpaper_path, win_x, win_y, win_w, win_h, screen_w, screen_h)
            {
                return sample;
            }
        }
    }

    // 2. Fallback to Windows solid desktop background color (COLOR_DESKTOP)
    let colorref = unsafe { GetSysColor(COLOR_DESKTOP) };
    let r = (colorref & 0xFF) as u8;
    let g = ((colorref >> 8) & 0xFF) as u8;
    let b = ((colorref >> 16) & 0xFF) as u8;
    let luma = compute_luma(r, g, b);
    BackgroundSample {
        r,
        g,
        b,
        luma,
        luma_std_dev: 0.0,
        is_dark_bg: luma < 0.50,
        is_busy: false,
        source: "solid_color",
    }
}

#[cfg(not(target_os = "windows"))]
pub fn sample_desktop_background(
    _win_x: i32,
    _win_y: i32,
    _win_w: u32,
    _win_h: u32,
) -> BackgroundSample {
    BackgroundSample::fallback_dark()
}

#[cfg(target_os = "windows")]
fn sample_wallpaper_image(
    path: &std::path::Path,
    win_x: i32,
    win_y: i32,
    win_w: u32,
    win_h: u32,
    screen_w: f32,
    screen_h: f32,
) -> Option<BackgroundSample> {
    use image::GenericImageView;

    let img = image::open(path).ok()?;
    let (img_w, img_h) = img.dimensions();
    if img_w == 0 || img_h == 0 {
        return None;
    }

    // Map screen rect into wallpaper coordinates using Windows "Fill" aspect-ratio scaling
    let img_wf = img_w as f32;
    let img_hf = img_h as f32;
    let screen_aspect = screen_w / screen_h;
    let img_aspect = img_wf / img_hf;

    let (crop_x, crop_y, crop_w, crop_h) = if img_aspect > screen_aspect {
        let visible_w = img_hf * screen_aspect;
        ((img_wf - visible_w) * 0.5, 0.0, visible_w, img_hf)
    } else {
        let visible_h = img_wf / screen_aspect;
        (0.0, (img_hf - visible_h) * 0.5, img_wf, visible_h)
    };

    // Normalized window bounds on primary screen (clamped safely for multi-monitor offsets)
    let norm_x0 = ((win_x as f32) / screen_w).rem_euclid(1.0).clamp(0.0, 0.95);
    let norm_y0 = ((win_y as f32) / screen_h).rem_euclid(1.0).clamp(0.0, 0.95);
    let norm_w = ((win_w as f32) / screen_w).clamp(0.05, 1.0 - norm_x0);
    let norm_h = ((win_h as f32) / screen_h).clamp(0.05, 1.0 - norm_y0);

    let region_x0 = (crop_x + norm_x0 * crop_w).clamp(0.0, img_wf - 1.0);
    let region_y0 = (crop_y + norm_y0 * crop_h).clamp(0.0, img_hf - 1.0);
    let region_w = (norm_w * crop_w).max(1.0);
    let region_h = (norm_h * crop_h).max(1.0);

    let grid = 24u32;
    let mut sum_r: f64 = 0.0;
    let mut sum_g: f64 = 0.0;
    let mut sum_b: f64 = 0.0;
    let mut lumas = Vec::with_capacity((grid * grid) as usize);

    for gy in 0..grid {
        let py = (region_y0 + ((gy as f32 + 0.5) / grid as f32) * region_h)
            .clamp(0.0, img_hf - 1.0) as u32;
        for gx in 0..grid {
            let px = (region_x0 + ((gx as f32 + 0.5) / grid as f32) * region_w)
                .clamp(0.0, img_wf - 1.0) as u32;
            let pixel = img.get_pixel(px, py);
            let r = pixel[0];
            let g = pixel[1];
            let b = pixel[2];
            sum_r += r as f64;
            sum_g += g as f64;
            sum_b += b as f64;
            lumas.push(compute_luma(r, g, b));
        }
    }

    if lumas.is_empty() {
        return None;
    }

    let n = lumas.len() as f64;
    let avg_r = (sum_r / n).round().clamp(0.0, 255.0) as u8;
    let avg_g = (sum_g / n).round().clamp(0.0, 255.0) as u8;
    let avg_b = (sum_b / n).round().clamp(0.0, 255.0) as u8;
    let mean_luma = (lumas.iter().map(|&l| l as f64).sum::<f64>() / n) as f32;
    let variance = lumas
        .iter()
        .map(|&l| {
            let d = (l - mean_luma) as f64;
            d * d
        })
        .sum::<f64>()
        / n;
    let std_dev = (variance.sqrt()) as f32;

    Some(BackgroundSample {
        r: avg_r,
        g: avg_g,
        b: avg_b,
        luma: mean_luma,
        luma_std_dev: std_dev,
        is_dark_bg: mean_luma < 0.50,
        is_busy: std_dev > 0.17,
        source: "wallpaper",
    })
}

fn compute_luma(r: u8, g: u8, b: u8) -> f32 {
    (0.2126 * (r as f32) + 0.7152 * (g as f32) + 0.0722 * (b as f32)) / 255.0
}
