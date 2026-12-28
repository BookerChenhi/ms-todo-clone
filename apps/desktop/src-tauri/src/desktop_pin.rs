/// Keeps the Desktop Stick window visible above the Windows desktop even when
/// the user presses `Win + D` or clicks the bottom-right "Show Desktop" corner
/// (compatible with Windows 10, Windows 11 22H2/23H2, and Windows 11 24H2),
/// while staying cleanly BELOW normal application windows during everyday work.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum StickZAction {
    /// Window is already cleanly placed above desktop and below active apps.
    NoOp,
    /// Show Desktop is active (or no normal app covers the desktop): lift right above desktop.
    PlaceAboveRaisedDesktop,
    /// Normal apps are open: drop any temporary topmost flag and sit right above desktop / below apps.
    PlaceBelowBottomNormalApp,
}

pub(crate) fn is_desktop_class_name(class_name: &str) -> bool {
    class_name.eq_ignore_ascii_case("Progman") || class_name.eq_ignore_ascii_case("WorkerW")
}

pub(crate) fn is_taskbar_class_name(class_name: &str) -> bool {
    class_name.eq_ignore_ascii_case("Shell_TrayWnd")
        || class_name.eq_ignore_ascii_case("Shell_SecondaryTrayWnd")
}

pub(crate) fn is_shell_trigger_class(class_name: &str) -> bool {
    is_desktop_class_name(class_name) || is_taskbar_class_name(class_name)
}

pub(crate) fn decide_stick_z_action(
    desktop_above_me: bool,
    has_normal_app_above_desktop: bool,
    is_currently_topmost: bool,
    already_directly_above_desktop: bool,
    foreground_is_desktop: bool,
) -> StickZAction {
    if desktop_above_me || (!has_normal_app_above_desktop && foreground_is_desktop) {
        return StickZAction::PlaceAboveRaisedDesktop;
    }

    if !has_normal_app_above_desktop {
        // Desktop has no covering normal app windows (e.g. all apps minimized/closed).
        // If we are not topmost and already directly above desktop, leave undisturbed.
        if !is_currently_topmost && already_directly_above_desktop {
            return StickZAction::NoOp;
        }
        return StickZAction::PlaceAboveRaisedDesktop;
    }

    // Normal apps are open above the desktop: ensure we are NOT topmost and sit right below the bottom-most app.
    if is_currently_topmost || !already_directly_above_desktop {
        StickZAction::PlaceBelowBottomNormalApp
    } else {
        StickZAction::NoOp
    }
}

#[cfg(target_os = "windows")]
mod win_impl {
    use super::*;
    use std::ptr;
    use std::sync::OnceLock;
    use windows_sys::Win32::Foundation::{HWND, RECT};
    use windows_sys::Win32::UI::Accessibility::{SetWinEventHook, HWINEVENTHOOK};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        DispatchMessageW, FindWindowExW, FindWindowW, GetClassNameW, GetForegroundWindow,
        GetMessageW, GetShellWindow, GetWindow, GetWindowLongPtrW, GetWindowRect, IsIconic,
        IsWindowVisible, SetWindowPos, ShowWindow, TranslateMessage, EVENT_SYSTEM_FOREGROUND,
        EVENT_SYSTEM_MINIMIZESTART, GWL_EXSTYLE, GW_HWNDPREV, HWND_NOTOPMOST, HWND_TOP,
        HWND_TOPMOST, MSG, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW,
        SW_SHOWNOACTIVATE, WINEVENT_OUTOFCONTEXT, WS_EX_TOOLWINDOW, WS_EX_TOPMOST,
    };

    fn to_wide_null(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    unsafe fn get_class_name(hwnd: HWND) -> String {
        if hwnd.is_null() {
            return String::new();
        }
        let mut buf = [0u16; 128];
        let len = GetClassNameW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
        if len <= 0 {
            String::new()
        } else {
            String::from_utf16_lossy(&buf[..len as usize])
        }
    }

    /// Finds the active top-level desktop window (`Progman` or `WorkerW`) hosting `SHELLDLL_DefView`.
    /// Works across Windows 10, Windows 11 22H2/23H2, and Windows 11 24H2.
    unsafe fn find_desktop_host_hwnd() -> Option<HWND> {
        let progman_cls = to_wide_null("Progman");
        let defview_cls = to_wide_null("SHELLDLL_DefView");
        let workerw_cls = to_wide_null("WorkerW");

        let progman = FindWindowW(progman_cls.as_ptr(), ptr::null());
        if !progman.is_null() {
            let defview = FindWindowExW(progman, ptr::null_mut(), defview_cls.as_ptr(), ptr::null());
            if !defview.is_null() {
                return Some(progman);
            }
        }

        let mut worker: HWND = ptr::null_mut();
        for _ in 0..128 {
            worker = FindWindowExW(ptr::null_mut(), worker, workerw_cls.as_ptr(), ptr::null());
            if worker.is_null() {
                break;
            }
            let defview = FindWindowExW(worker, ptr::null_mut(), defview_cls.as_ptr(), ptr::null());
            if !defview.is_null() {
                return Some(worker);
            }
        }

        let shell = GetShellWindow();
        if !shell.is_null() {
            return Some(shell);
        }
        if !progman.is_null() {
            return Some(progman);
        }
        None
    }

    /// Returns `true` if `candidate` appears strictly ABOVE `reference` in Z-order.
    unsafe fn is_window_above(candidate: HWND, reference: HWND) -> bool {
        if candidate.is_null() || reference.is_null() || candidate == reference {
            return false;
        }
        let mut cur = GetWindow(reference, GW_HWNDPREV);
        for _ in 0..512 {
            if cur.is_null() {
                return false;
            }
            if cur == candidate {
                return true;
            }
            cur = GetWindow(cur, GW_HWNDPREV);
        }
        false
    }

    unsafe fn is_topmost(hwnd: HWND) -> bool {
        if hwnd.is_null() {
            return false;
        }
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        (ex & WS_EX_TOPMOST) != 0
    }

    unsafe fn is_visible_normal_app_window(w: HWND, my_hwnd: HWND, desktop_host: HWND) -> bool {
        if w.is_null() || w == my_hwnd || w == desktop_host {
            return false;
        }
        if IsWindowVisible(w) == 0 || IsIconic(w) != 0 {
            return false;
        }
        let ex = GetWindowLongPtrW(w, GWL_EXSTYLE) as u32;
        if (ex & WS_EX_TOPMOST) != 0 || (ex & WS_EX_TOOLWINDOW) != 0 {
            return false;
        }
        let mut rect = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        if GetWindowRect(w, &mut rect) == 0 {
            return false;
        }
        if rect.right - rect.left < 20 || rect.bottom - rect.top < 20 {
            return false;
        }
        let cls = get_class_name(w);
        if is_shell_trigger_class(&cls)
            || cls.eq_ignore_ascii_case("Windows.UI.Core.CoreWindow")
            || cls.eq_ignore_ascii_case("EdgeUiInputTopWndClass")
            || cls.eq_ignore_ascii_case("Shell_InputSwitchTopLevelWindow")
        {
            return false;
        }
        true
    }

    /// Walks up from `desktop_host` to find the bottom-most visible normal app window above the desktop.
    unsafe fn find_bottom_normal_app_above_desktop(
        my_hwnd: HWND,
        desktop_host: HWND,
    ) -> Option<HWND> {
        let mut cur = GetWindow(desktop_host, GW_HWNDPREV);
        for _ in 0..512 {
            if cur.is_null() {
                break;
            }
            if is_visible_normal_app_window(cur, my_hwnd, desktop_host) {
                return Some(cur);
            }
            cur = GetWindow(cur, GW_HWNDPREV);
        }
        None
    }

    /// Ensures the Stick Mode window is visible (never minimized/hidden by `Win+D` or bottom-right Show Desktop),
    /// stays above the desktop wallpaper & icons, and stays below normal apps when apps are open.
    pub fn sync_stick_window_z_order(raw_hwnd: isize) {
        if raw_hwnd == 0 {
            return;
        }
        let my_hwnd = raw_hwnd as HWND;
        unsafe {
            let was_hidden_or_iconic = IsIconic(my_hwnd) != 0 || IsWindowVisible(my_hwnd) == 0;
            if was_hidden_or_iconic {
                let _ = ShowWindow(my_hwnd, SW_SHOWNOACTIVATE);
            }

            let Some(desktop_host) = find_desktop_host_hwnd() else {
                return;
            };

            let desktop_above_me = is_window_above(desktop_host, my_hwnd);
            let bottom_normal_app = find_bottom_normal_app_above_desktop(my_hwnd, desktop_host);
            let currently_topmost = is_topmost(my_hwnd);
            let fg = GetForegroundWindow();
            let fg_cls = get_class_name(fg);
            let foreground_is_desktop = fg == desktop_host || is_desktop_class_name(&fg_cls);
            let already_directly_above_desktop =
                !was_hidden_or_iconic && GetWindow(desktop_host, GW_HWNDPREV) == my_hwnd;

            let action = decide_stick_z_action(
                desktop_above_me,
                bottom_normal_app.is_some(),
                currently_topmost,
                already_directly_above_desktop,
                foreground_is_desktop,
            );

            let flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW;
            match action {
                StickZAction::NoOp => {}
                StickZAction::PlaceAboveRaisedDesktop => {
                    // Step 1: Try standard HWND_TOP (sufficient on Windows 10 & Windows 11 22H2/23H2)
                    if !currently_topmost {
                        let _ = SetWindowPos(my_hwnd, HWND_TOP, 0, 0, 0, 0, flags);
                    }
                    // Step 2: Verify Z-order! On Windows 11 24H2, Win+D raises the desktop into an
                    // elevated band above HWND_TOP. If desktop_host is STILL above us, temporarily
                    // elevate to HWND_TOPMOST ONLY while Show Desktop is active; as soon as any
                    // normal app is focused/restored, EVENT_SYSTEM_FOREGROUND drops HWND_NOTOPMOST.
                    if is_window_above(desktop_host, my_hwnd) {
                        let _ = SetWindowPos(my_hwnd, HWND_TOPMOST, 0, 0, 0, 0, flags);
                    }
                }
                StickZAction::PlaceBelowBottomNormalApp => {
                    if currently_topmost {
                        let _ = SetWindowPos(my_hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, flags);
                    }
                    if let Some(app_above) = bottom_normal_app {
                        let _ = SetWindowPos(my_hwnd, app_above, 0, 0, 0, 0, flags);
                    }
                }
            }
        }
    }

    /// Cleanly removes any temporary topmost state when exiting Stick Mode back to normal window mode.
    pub fn release_stick_window(raw_hwnd: isize) {
        if raw_hwnd == 0 {
            return;
        }
        let my_hwnd = raw_hwnd as HWND;
        unsafe {
            if is_topmost(my_hwnd) {
                let _ = SetWindowPos(
                    my_hwnd,
                    HWND_NOTOPMOST,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                );
            }
        }
    }

    static EVENT_CALLBACK: OnceLock<Box<dyn Fn(bool) + Send + Sync + 'static>> = OnceLock::new();

    unsafe extern "system" fn win_event_proc(
        _hook: HWINEVENTHOOK,
        event: u32,
        hwnd: HWND,
        _id_object: i32,
        _id_child: i32,
        _event_thread: u32,
        _event_time: u32,
    ) {
        if let Some(cb) = EVENT_CALLBACK.get() {
            let is_shell_or_minimize = if event == EVENT_SYSTEM_MINIMIZESTART {
                true
            } else {
                let cls = get_class_name(hwnd);
                is_shell_trigger_class(&cls)
            };
            cb(is_shell_or_minimize);
        }
    }

    /// Starts a dedicated Win32 `SetWinEventHook` listener thread to detect `Win+D`,
    /// bottom-right "Show Desktop" clicks, app switches, and minimize events in real time (<5ms).
    pub fn start_show_desktop_guard<F>(on_event: F)
    where
        F: Fn(bool) + Send + Sync + 'static,
    {
        if EVENT_CALLBACK.set(Box::new(on_event)).is_err() {
            return;
        }
        std::thread::spawn(|| unsafe {
            let _hook_fg = SetWinEventHook(
                EVENT_SYSTEM_FOREGROUND,
                EVENT_SYSTEM_FOREGROUND,
                ptr::null_mut(),
                Some(win_event_proc),
                0,
                0,
                WINEVENT_OUTOFCONTEXT,
            );
            let _hook_min = SetWinEventHook(
                EVENT_SYSTEM_MINIMIZESTART,
                EVENT_SYSTEM_MINIMIZESTART,
                ptr::null_mut(),
                Some(win_event_proc),
                0,
                0,
                WINEVENT_OUTOFCONTEXT,
            );

            let mut msg: MSG = std::mem::zeroed();
            while GetMessageW(&mut msg, ptr::null_mut(), 0, 0) > 0 {
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        });
    }
}

#[cfg(target_os = "windows")]
pub use win_impl::{release_stick_window, start_show_desktop_guard, sync_stick_window_z_order};

#[cfg(not(target_os = "windows"))]
pub fn sync_stick_window_z_order(_raw_hwnd: isize) {}

#[cfg(not(target_os = "windows"))]
pub fn release_stick_window(_raw_hwnd: isize) {}

#[cfg(not(target_os = "windows"))]
pub fn start_show_desktop_guard<F>(_on_event: F)
where
    F: Fn(bool) + Send + Sync + 'static,
{
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shell_class_matching_recognizes_desktop_and_taskbar() {
        assert!(is_desktop_class_name("Progman"));
        assert!(is_desktop_class_name("WorkerW"));
        assert!(is_desktop_class_name("workerw"));
        assert!(!is_desktop_class_name("Chrome_WidgetWin_1"));

        assert!(is_taskbar_class_name("Shell_TrayWnd"));
        assert!(is_taskbar_class_name("Shell_SecondaryTrayWnd"));
        assert!(is_shell_trigger_class("WorkerW"));
        assert!(is_shell_trigger_class("Shell_TrayWnd"));
        assert!(!is_shell_trigger_class("Notepad"));
    }

    #[test]
    fn win_d_raises_desktop_triggers_place_above_desktop() {
        // User pressed Win+D -> desktop window is now above our stick window
        assert_eq!(
            decide_stick_z_action(true, false, false, false, true),
            StickZAction::PlaceAboveRaisedDesktop
        );
        // Even if Windows still reports an app handle, desktop_above_me takes priority
        assert_eq!(
            decide_stick_z_action(true, true, false, false, true),
            StickZAction::PlaceAboveRaisedDesktop
        );
    }

    #[test]
    fn switching_back_to_normal_app_drops_topmost_and_sits_below_apps() {
        // Previously elevated to topmost during Win+D on Win11 24H2; now Chrome opened
        assert_eq!(
            decide_stick_z_action(false, true, true, false, false),
            StickZAction::PlaceBelowBottomNormalApp
        );
        // Already sitting cleanly above desktop & below Chrome -> zero-flicker NoOp
        assert_eq!(
            decide_stick_z_action(false, true, false, true, false),
            StickZAction::NoOp
        );
    }

    #[test]
    fn empty_desktop_steady_state_is_noop() {
        assert_eq!(
            decide_stick_z_action(false, false, false, true, false),
            StickZAction::NoOp
        );
    }
}
