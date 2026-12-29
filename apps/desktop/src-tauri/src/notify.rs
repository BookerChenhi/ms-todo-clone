/// Maximum-urgency Windows 10/11 desktop notification delivery:
/// 1. Registers HKCU AppUserModelID (`com.mstodoclone.desktop` / `com.mstodoclone.local`) AND
///    explicitly enables per-app banner & urgent priority flags under
///    `HKCU\Software\Microsoft\Windows\CurrentVersion\Notifications\Settings\<AUMID>`
///    (`Enabled=1`, `ShowBanner=1`, `ShowInActionCenter=1`, `AllowUrgentNotifications=1`, `Rank=0`).
/// 2. Tier 1 (Primary): Native WinRT Toast using `scenario="alarm"` + `duration="long"` +
///    system `<actions>` (Snooze 5m/15m/1h + Dismiss "知道了" — required by Windows so `scenario="alarm"`
///    is never downgraded!) + `ToastNotificationPriority::High` + `SetSuppressPopup(false)`.
///    This is the highest notification urgency level supported by Windows 10/11: displays pre-expanded
///    in the bottom-right corner, stays on screen until dismissed, and breaks through Focus Assist / DND.
/// 3. Tier 2 (AUMID Fallback): Retries the same high-urgency XML via `POWERSHELL_APP_ID`.
/// 4. Tier 3 (Guaranteed Visual Safety Net): If Windows reports global/app banners disabled,
///    quiet/fullscreen/presentation mode (`SHQueryUserNotificationState`), or WinRT failure,
///    immediately renders a sleek native Win32 Always-On-Top Bottom-Right Floating Reminder Banner
///    (`WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE`) right above the taskbar corner.

pub(crate) fn escape_xml_text(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 16);
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            // Strip illegal XML 1.0 control characters while keeping newline/tab
            c if c.is_control() && c != '\n' && c != '\r' && c != '\t' => {}
            c => out.push(c),
        }
    }
    out
}

/// Builds Windows 10/11 maximum-urgency `scenario="alarm"` Toast XML with system-handled
/// Snooze & Dismiss buttons (required by Windows so the OS does not silently downgrade the
/// alarm/reminder scenario into a normal low-priority notification).
pub(crate) fn build_high_priority_toast_xml(title: &str, body: &str) -> String {
    let safe_title = escape_xml_text(title);
    let safe_body = escape_xml_text(body);
    format!(
        r#"<toast scenario="alarm" duration="long">
  <visual>
    <binding template="ToastGeneric">
      <text>{safe_title}</text>
      <text>{safe_body}</text>
    </binding>
  </visual>
  <actions>
    <input id="snoozeTime" type="selection" defaultInput="5">
      <selection id="5" content="5 分钟后提醒" />
      <selection id="15" content="15 分钟后提醒" />
      <selection id="60" content="1 小时后提醒" />
    </input>
    <action activationType="system" arguments="snooze" hint-inputId="snoozeTime" content="稍后提醒" />
    <action activationType="system" arguments="dismiss" content="知道了" />
  </actions>
  <audio src="ms-winsoundevent:Notification.Reminder" loop="false" />
</toast>"#
    )
}

#[cfg(target_os = "windows")]
mod win_impl {
    use super::*;
    use std::ptr;
    use std::sync::OnceLock;
    use windows::core::HSTRING;
    use windows::Data::Xml::Dom::XmlDocument;
    use windows::UI::Notifications::{
        NotificationSetting, ToastNotification, ToastNotificationManager,
        ToastNotificationPriority,
    };
    use windows_sys::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, RECT, WPARAM};
    use windows_sys::Win32::Graphics::Gdi::{
        BeginPaint, CreateFontW, CreateSolidBrush, DeleteObject, DrawTextW, EndPaint, FillRect,
        SelectObject, SetBkMode, SetTextColor, CLEARTYPE_QUALITY, DEFAULT_CHARSET,
        DEFAULT_PITCH, DT_END_ELLIPSIS, DT_LEFT, DT_NOPREFIX, DT_SINGLELINE, DT_WORDBREAK,
        FF_SWISS, FW_BOLD, FW_NORMAL, OUT_DEFAULT_PRECIS, PAINTSTRUCT, TRANSPARENT,
    };
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyW, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW, HKEY,
        HKEY_CURRENT_USER, KEY_READ, REG_DWORD, REG_SZ, REG_VALUE_TYPE,
    };
    use windows_sys::Win32::UI::Shell::{
        SetCurrentProcessExplicitAppUserModelID, SHQueryUserNotificationState,
        QUNS_ACCEPTS_NOTIFICATIONS,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetMessageW,
        GetWindowLongPtrW, KillTimer, LoadCursorW, PostQuitMessage, RegisterClassExW,
        SetTimer, SetWindowLongPtrW, ShowWindow, SystemParametersInfoW, TranslateMessage,
        CS_DROPSHADOW, GWLP_USERDATA, IDC_HAND, MSG, SPI_GETWORKAREA, SW_SHOWNOACTIVATE,
        WM_DESTROY, WM_LBUTTONUP, WM_NCCREATE, WM_PAINT, WM_RBUTTONUP, WM_TIMER,
        WNDCLASSEXW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP,
    };

    const POWERSHELL_APP_ID: &str =
        "{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe";

    fn app_aumid() -> &'static str {
        if cfg!(feature = "local-edition") {
            "com.mstodoclone.local"
        } else {
            "com.mstodoclone.desktop"
        }
    }

    fn app_display_name() -> &'static str {
        if cfg!(feature = "local-edition") {
            "To Do Local"
        } else {
            "To Do"
        }
    }

    fn to_wide_null(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    unsafe fn write_reg_dword(hkey: HKEY, name: &str, value: u32) {
        let name_w = to_wide_null(name);
        let _ = RegSetValueExW(
            hkey,
            name_w.as_ptr(),
            0,
            REG_DWORD,
            &value as *const u32 as *const u8,
            std::mem::size_of::<u32>() as u32,
        );
    }

    unsafe fn write_reg_sz(hkey: HKEY, name: &str, value: &str) {
        let name_w = to_wide_null(name);
        let val_w = to_wide_null(value);
        let _ = RegSetValueExW(
            hkey,
            name_w.as_ptr(),
            0,
            REG_SZ,
            val_w.as_ptr() as *const u8,
            (val_w.len() * std::mem::size_of::<u16>()) as u32,
        );
    }

    /// Registers both the HKCU AppUserModelID AND per-app Windows Notification Settings
    /// so Windows 10/11 explicitly permits bottom-right popup banners & urgent alerts.
    pub fn init_windows_aumid() {
        let aumid = app_aumid();
        let display_name = app_display_name();

        unsafe {
            let aumid_w = to_wide_null(aumid);
            let _ = SetCurrentProcessExplicitAppUserModelID(aumid_w.as_ptr());

            // 1. HKCU\Software\Classes\AppUserModelId\<AUMID>
            let class_subkey = to_wide_null(&format!(r"Software\Classes\AppUserModelId\{aumid}"));
            let mut hkey: HKEY = ptr::null_mut();
            if RegCreateKeyW(HKEY_CURRENT_USER, class_subkey.as_ptr(), &mut hkey) == 0
                && !hkey.is_null()
            {
                write_reg_sz(hkey, "DisplayName", display_name);
                write_reg_sz(hkey, "IconBackgroundColor", "FF2564CF");
                write_reg_dword(hkey, "ShowInSettings", 1);
                let _ = RegCloseKey(hkey);
            }

            // 2. HKCU\Software\Microsoft\Windows\CurrentVersion\Notifications\Settings\<AUMID>
            // Explicitly enable popup banner, action center, sound, urgent priority, and top rank!
            let notif_subkey = to_wide_null(&format!(
                r"Software\Microsoft\Windows\CurrentVersion\Notifications\Settings\{aumid}"
            ));
            let mut nhkey: HKEY = ptr::null_mut();
            if RegCreateKeyW(HKEY_CURRENT_USER, notif_subkey.as_ptr(), &mut nhkey) == 0
                && !nhkey.is_null()
            {
                write_reg_dword(nhkey, "Enabled", 1);
                write_reg_dword(nhkey, "ShowInActionCenter", 1);
                write_reg_dword(nhkey, "ShowBanner", 1);
                write_reg_dword(nhkey, "AllowUrgentNotifications", 1);
                write_reg_dword(nhkey, "Rank", 0);
                let _ = RegCloseKey(nhkey);
            }
        }
    }

    fn is_global_toast_banner_disabled_in_registry() -> bool {
        unsafe {
            let subkey = to_wide_null(
                r"Software\Microsoft\Windows\CurrentVersion\Notifications\Settings",
            );
            let mut hkey: HKEY = ptr::null_mut();
            if RegOpenKeyExW(HKEY_CURRENT_USER, subkey.as_ptr(), 0, KEY_READ, &mut hkey) != 0
                || hkey.is_null()
            {
                return false;
            }
            let val_name = to_wide_null("NOC_GLOBAL_SETTING_TOASTS_ENABLED");
            let mut enabled: u32 = 1;
            let mut val_type: REG_VALUE_TYPE = 0;
            let mut size: u32 = std::mem::size_of::<u32>() as u32;
            let ok = RegQueryValueExW(
                hkey,
                val_name.as_ptr(),
                ptr::null(),
                &mut val_type,
                &mut enabled as *mut u32 as *mut u8,
                &mut size,
            ) == 0
                && val_type == REG_DWORD;
            let _ = RegCloseKey(hkey);
            ok && enabled == 0
        }
    }

    fn is_windows_suppressing_banners() -> bool {
        if is_global_toast_banner_disabled_in_registry() {
            return true;
        }
        unsafe {
            let mut state = 0i32;
            if SHQueryUserNotificationState(&mut state) == 0 {
                return state != QUNS_ACCEPTS_NOTIFICATIONS;
            }
        }
        false
    }

    fn send_winrt_alarm_toast(aumid: &str, xml_str: &str) -> Result<bool, String> {
        let doc = XmlDocument::new().map_err(|e| format!("XmlDocument::new 失败: {e:?}"))?;
        doc.LoadXml(&HSTRING::from(xml_str))
            .map_err(|e| format!("XmlDocument::LoadXml 失败: {e:?}"))?;

        let toast = ToastNotification::CreateToastNotification(&doc)
            .map_err(|e| format!("CreateToastNotification 失败: {e:?}"))?;
        let _ = toast.SetPriority(ToastNotificationPriority::High);
        let _ = toast.SetSuppressPopup(false);

        let notifier = ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(aumid))
            .map_err(|e| format!("CreateToastNotifierWithId({aumid}) 失败: {e:?}"))?;

        let setting_enabled = notifier
            .Setting()
            .map(|s| s == NotificationSetting::Enabled)
            .unwrap_or(true);

        notifier
            .Show(&toast)
            .map_err(|e| format!("ToastNotifier::Show 失败: {e:?}"))?;

        std::thread::sleep(std::time::Duration::from_millis(15));
        Ok(setting_enabled)
    }

    // --- Sleek Native Win32 Always-On-Top Bottom-Right Floating Reminder Banner ---
    // Shown whenever Windows suppresses OS banners (Focus Assist / DND / Fullscreen /
    // Global Banners Off / WinRT error), guaranteeing the user ALWAYS sees a crisp
    // bottom-right corner popup without stealing keyboard focus.

    struct BannerPayload {
        title: Vec<u16>,
        body: Vec<u16>,
    }

    const BANNER_CLASS_NAME: &str = "MsTodoCloneReminderBannerWnd";
    const BANNER_TIMER_ID: usize = 1;
    static BANNER_CLASS_REGISTERED: OnceLock<bool> = OnceLock::new();

    const fn rgb(r: u8, g: u8, b: u8) -> COLORREF {
        (r as u32) | ((g as u32) << 8) | ((b as u32) << 16)
    }

    unsafe extern "system" fn banner_wnd_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        match msg {
            WM_NCCREATE => {
                let cs = lparam as *const windows_sys::Win32::UI::WindowsAndMessaging::CREATESTRUCTW;
                if !cs.is_null() {
                    let payload_ptr = (*cs).lpCreateParams as isize;
                    SetWindowLongPtrW(hwnd, GWLP_USERDATA, payload_ptr);
                }
                DefWindowProcW(hwnd, msg, wparam, lparam)
            }
            WM_PAINT => {
                let mut ps: PAINTSTRUCT = std::mem::zeroed();
                let hdc = BeginPaint(hwnd, &mut ps);
                let mut rc = RECT {
                    left: 0,
                    top: 0,
                    right: 368,
                    bottom: 112,
                };
                // Outer subtle border
                let border_brush = CreateSolidBrush(rgb(37, 100, 207));
                FillRect(hdc, &rc, border_brush);
                DeleteObject(border_brush);

                // Inner crisp card background
                let inner_rc = RECT {
                    left: 1,
                    top: 1,
                    right: rc.right - 1,
                    bottom: rc.bottom - 1,
                };
                let bg_brush = CreateSolidBrush(rgb(255, 255, 255));
                FillRect(hdc, &inner_rc, bg_brush);
                DeleteObject(bg_brush);

                // Microsoft To Do blue accent bar on the left
                let accent_rc = RECT {
                    left: 1,
                    top: 1,
                    right: 7,
                    bottom: rc.bottom - 1,
                };
                let accent_brush = CreateSolidBrush(rgb(37, 100, 207));
                FillRect(hdc, &accent_rc, accent_brush);
                DeleteObject(accent_brush);

                SetBkMode(hdc, TRANSPARENT as i32);
                let font_face = to_wide_null("Microsoft YaHei UI");

                let header_font = CreateFontW(
                    -12,
                    0,
                    0,
                    0,
                    FW_BOLD as i32,
                    0,
                    0,
                    0,
                    DEFAULT_CHARSET as u32,
                    OUT_DEFAULT_PRECIS as u32,
                    0,
                    CLEARTYPE_QUALITY as u32,
                    (DEFAULT_PITCH | FF_SWISS) as u32,
                    font_face.as_ptr(),
                );
                let title_font = CreateFontW(
                    -16,
                    0,
                    0,
                    0,
                    FW_BOLD as i32,
                    0,
                    0,
                    0,
                    DEFAULT_CHARSET as u32,
                    OUT_DEFAULT_PRECIS as u32,
                    0,
                    CLEARTYPE_QUALITY as u32,
                    (DEFAULT_PITCH | FF_SWISS) as u32,
                    font_face.as_ptr(),
                );
                let body_font = CreateFontW(
                    -14,
                    0,
                    0,
                    0,
                    FW_NORMAL as i32,
                    0,
                    0,
                    0,
                    DEFAULT_CHARSET as u32,
                    OUT_DEFAULT_PRECIS as u32,
                    0,
                    CLEARTYPE_QUALITY as u32,
                    (DEFAULT_PITCH | FF_SWISS) as u32,
                    font_face.as_ptr(),
                );

                // App badge header
                let old_font = SelectObject(hdc, header_font);
                SetTextColor(hdc, rgb(37, 100, 207));
                let badge = to_wide_null("To Do 提醒 · 点击关闭");
                let mut badge_rc = RECT {
                    left: 18,
                    top: 10,
                    right: 354,
                    bottom: 28,
                };
                DrawTextW(
                    hdc,
                    badge.as_ptr(),
                    -1,
                    &mut badge_rc,
                    DT_LEFT | DT_SINGLELINE | DT_NOPREFIX,
                );

                let payload_ptr = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *const BannerPayload;
                if !payload_ptr.is_null() {
                    let payload = &*payload_ptr;

                    SelectObject(hdc, title_font);
                    SetTextColor(hdc, rgb(31, 31, 31));
                    let mut title_rc = RECT {
                        left: 18,
                        top: 32,
                        right: 354,
                        bottom: 56,
                    };
                    DrawTextW(
                        hdc,
                        payload.title.as_ptr(),
                        -1,
                        &mut title_rc,
                        DT_LEFT | DT_SINGLELINE | DT_END_ELLIPSIS | DT_NOPREFIX,
                    );

                    SelectObject(hdc, body_font);
                    SetTextColor(hdc, rgb(96, 94, 92));
                    let mut body_rc = RECT {
                        left: 18,
                        top: 60,
                        right: 354,
                        bottom: 102,
                    };
                    DrawTextW(
                        hdc,
                        payload.body.as_ptr(),
                        -1,
                        &mut body_rc,
                        DT_LEFT | DT_WORDBREAK | DT_END_ELLIPSIS | DT_NOPREFIX,
                    );
                }

                SelectObject(hdc, old_font);
                DeleteObject(header_font);
                DeleteObject(title_font);
                DeleteObject(body_font);
                EndPaint(hwnd, &ps);
                0
            }
            WM_LBUTTONUP | WM_RBUTTONUP | WM_TIMER => {
                let _ = KillTimer(hwnd, BANNER_TIMER_ID);
                let _ = DestroyWindow(hwnd);
                0
            }
            WM_DESTROY => {
                let payload_ptr = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *mut BannerPayload;
                if !payload_ptr.is_null() {
                    SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
                    drop(Box::from_raw(payload_ptr));
                }
                PostQuitMessage(0);
                0
            }
            _ => DefWindowProcW(hwnd, msg, wparam, lparam),
        }
    }

    pub fn show_native_corner_banner(title: &str, body: &str) {
        let title_w = to_wide_null(title);
        let body_w = to_wide_null(body);

        std::thread::spawn(move || unsafe {
            let class_w = to_wide_null(BANNER_CLASS_NAME);
            BANNER_CLASS_REGISTERED.get_or_init(|| {
                let mut wc: WNDCLASSEXW = std::mem::zeroed();
                wc.cbSize = std::mem::size_of::<WNDCLASSEXW>() as u32;
                wc.style = CS_DROPSHADOW;
                wc.lpfnWndProc = Some(banner_wnd_proc);
                wc.hCursor = LoadCursorW(ptr::null_mut(), IDC_HAND);
                wc.lpszClassName = class_w.as_ptr();
                RegisterClassExW(&wc) != 0
            });

            let mut work = RECT {
                left: 0,
                top: 0,
                right: 1920,
                bottom: 1040,
            };
            let _ = SystemParametersInfoW(
                SPI_GETWORKAREA,
                0,
                &mut work as *mut RECT as *mut core::ffi::c_void,
                0,
            );

            let width = 368;
            let height = 112;
            let x = (work.right - width - 16).max(work.left + 8);
            let y = (work.bottom - height - 16).max(work.top + 8);

            let payload = Box::new(BannerPayload {
                title: title_w,
                body: body_w,
            });
            let payload_ptr = Box::into_raw(payload);

            let hwnd = CreateWindowExW(
                WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
                class_w.as_ptr(),
                ptr::null(),
                WS_POPUP,
                x,
                y,
                width,
                height,
                ptr::null_mut(),
                ptr::null_mut(),
                ptr::null_mut(),
                payload_ptr as *const core::ffi::c_void,
            );

            if hwnd.is_null() {
                drop(Box::from_raw(payload_ptr));
                return;
            }

            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            let _ = SetTimer(hwnd, BANNER_TIMER_ID, 15_000, None);

            let mut msg: MSG = std::mem::zeroed();
            while GetMessageW(&mut msg, ptr::null_mut(), 0, 0) > 0 {
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        });
    }

    /// Sends a maximum-urgency Windows 10/11 Alarm Toast notification (pre-expanded,
    /// stays on screen until dismissed, breaks through Focus Assist / Do Not Disturb),
    /// with automatic native bottom-right floating banner fallback if Windows still
    /// suppresses OS banners.
    pub fn send_windows_toast(title: &str, body: &str) -> Result<(), String> {
        init_windows_aumid();

        let xml_str = build_high_priority_toast_xml(title, body);
        let title_owned = title.to_string();
        let body_owned = body.to_string();
        let xml_for_thread = xml_str.clone();

        let winrt_outcome = std::thread::spawn(move || -> Result<bool, String> {
            match send_winrt_alarm_toast(app_aumid(), &xml_for_thread) {
                Ok(setting_enabled) => Ok(setting_enabled),
                Err(primary_err) => match send_winrt_alarm_toast(POWERSHELL_APP_ID, &xml_for_thread)
                {
                    Ok(setting_enabled) => Ok(setting_enabled),
                    Err(ps_err) => Err(format!("primary={primary_err}; powershell={ps_err}")),
                },
            }
        })
        .join()
        .map_err(|_| "WinRT 通知线程 panic".to_string())?;

        match winrt_outcome {
            Ok(setting_enabled) => {
                // If Windows reports banners disabled or user is in quiet/fullscreen/presentation mode,
                // ALSO show our crisp always-on-top bottom-right corner popup so the reminder is never missed!
                if !setting_enabled || is_windows_suppressing_banners() {
                    show_native_corner_banner(&title_owned, &body_owned);
                }
                Ok(())
            }
            Err(_err) => {
                // WinRT completely blocked/unavailable -> guarantee visibility with native corner banner
                show_native_corner_banner(&title_owned, &body_owned);
                Ok(())
            }
        }
    }
}

#[cfg(target_os = "windows")]
pub use win_impl::{init_windows_aumid, send_windows_toast};

#[cfg(not(target_os = "windows"))]
pub fn init_windows_aumid() {}

#[cfg(not(target_os = "windows"))]
pub fn send_windows_toast(_title: &str, _body: &str) -> Result<(), String> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn toast_xml_uses_alarm_scenario_and_system_actions() {
        let xml = build_high_priority_toast_xml("To Do 提醒：交周报 <紧急>", "今天 & 明天 \"17:15\"");
        assert!(xml.contains(r#"scenario="alarm""#));
        assert!(xml.contains(r#"duration="long""#));
        assert!(xml.contains(r#"activationType="system" arguments="snooze""#));
        assert!(xml.contains(r#"activationType="system" arguments="dismiss""#));
        assert!(xml.contains("交周报 &lt;紧急&gt;"));
        assert!(xml.contains("今天 &amp; 明天 &quot;17:15&quot;"));
        assert!(xml.contains(r#"ms-winsoundevent:Notification.Reminder"#));
    }
}
