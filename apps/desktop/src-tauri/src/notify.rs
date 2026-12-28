/// Bulletproof native Windows 10/11 notification delivery:
/// 1. Registers an HKCU AppUserModelID (`com.mstodoclone.desktop` / `com.mstodoclone.local`) with
///    DisplayName = "To Do" (no admin rights required) and sets the process AUMID.
/// 2. Tier 1: Sends a native WinRT Action Center Toast via our own registered AUMID on a clean MTA thread.
/// 3. Tier 2: Falls back to `Toast::POWERSHELL_APP_ID` if Tier 1 returns an error.
/// 4. Tier 3: Falls back to Win32 `Shell_NotifyIconW(NIF_INFO)` (which Windows 10/11 renders as an
///    Action Center Toast banner even when WinRT toast delivery is restricted).

#[cfg(target_os = "windows")]
fn app_aumid() -> &'static str {
    if cfg!(feature = "local-edition") {
        "com.mstodoclone.local"
    } else {
        "com.mstodoclone.desktop"
    }
}

#[cfg(target_os = "windows")]
fn app_display_name() -> &'static str {
    if cfg!(feature = "local-edition") {
        "To Do Local"
    } else {
        "To Do"
    }
}

#[cfg(target_os = "windows")]
fn to_wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// Registers HKCU\Software\Classes\AppUserModelId\<AUMID> and calls
/// SetCurrentProcessExplicitAppUserModelID so Windows 10/11 displays native Toasts
/// branded as "To Do" in both NSIS-installed and Portable EXE modes.
#[cfg(target_os = "windows")]
pub fn init_windows_aumid() {
    use std::ptr;
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, REG_DWORD, REG_SZ,
    };
    use windows_sys::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID;

    let aumid = app_aumid();
    let display_name = app_display_name();

    unsafe {
        let aumid_w = to_wide_null(aumid);
        let _ = SetCurrentProcessExplicitAppUserModelID(aumid_w.as_ptr());

        let subkey_w = to_wide_null(&format!(r"Software\Classes\AppUserModelId\{aumid}"));
        let mut hkey: HKEY = ptr::null_mut();
        let status = RegCreateKeyW(HKEY_CURRENT_USER, subkey_w.as_ptr(), &mut hkey);
        if status == 0 && !hkey.is_null() {
            let name_val = to_wide_null("DisplayName");
            let display_w = to_wide_null(display_name);
            let _ = RegSetValueExW(
                hkey,
                name_val.as_ptr(),
                0,
                REG_SZ,
                display_w.as_ptr() as *const u8,
                (display_w.len() * std::mem::size_of::<u16>()) as u32,
            );

            let show_val = to_wide_null("ShowInSettings");
            let one: u32 = 1;
            let _ = RegSetValueExW(
                hkey,
                show_val.as_ptr(),
                0,
                REG_DWORD,
                &one as *const u32 as *const u8,
                std::mem::size_of::<u32>() as u32,
            );

            let _ = RegCloseKey(hkey);
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn init_windows_aumid() {}

#[cfg(target_os = "windows")]
fn copy_str_to_wide_buf<const N: usize>(src: &str, dst: &mut [u16; N]) {
    let mut i = 0;
    for ch in src.encode_utf16() {
        if i + 1 >= N {
            break;
        }
        dst[i] = ch;
        i += 1;
    }
    dst[i] = 0;
}

/// Win32 Shell_NotifyIconW (NIF_INFO) fallback — Windows 10/11 renders this directly
/// as a native Action Center Toast notification even if WinRT ToastNotificationManager fails.
#[cfg(target_os = "windows")]
fn send_shell_notify_balloon(title: &str, body: &str) -> Result<(), String> {
    use std::ptr;
    use std::sync::atomic::{AtomicU32, Ordering};
    use windows_sys::Win32::UI::Shell::{
        Shell_NotifyIconW, NIF_ICON, NIF_INFO, NIF_TIP, NIIF_INFO, NIM_ADD, NIM_DELETE,
        NOTIFYICONDATAW,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DestroyWindow, LoadIconW, HWND_MESSAGE, IDI_APPLICATION,
    };

    static COUNTER: AtomicU32 = AtomicU32::new(5000);
    let icon_id = COUNTER.fetch_add(1, Ordering::Relaxed);

    let title_owned = title.to_string();
    let body_owned = body.to_string();

    let (tx, rx) = std::sync::mpsc::channel::<Result<(), String>>();
    std::thread::spawn(move || unsafe {
        let class_name = to_wide_null("STATIC");
        let hwnd = CreateWindowExW(
            0,
            class_name.as_ptr(),
            ptr::null(),
            0,
            0,
            0,
            0,
            0,
            HWND_MESSAGE,
            ptr::null_mut(),
            ptr::null_mut(),
            ptr::null(),
        );
        if hwnd.is_null() {
            let _ = tx.send(Err("无法创建 Win32 消息窗口".to_string()));
            return;
        }

        let mut nid = NOTIFYICONDATAW::default();
        nid.cbSize = std::mem::size_of::<NOTIFYICONDATAW>() as u32;
        nid.hWnd = hwnd;
        nid.uID = icon_id;
        nid.uFlags = NIF_ICON | NIF_TIP | NIF_INFO;
        nid.hIcon = LoadIconW(ptr::null_mut(), IDI_APPLICATION);
        nid.dwInfoFlags = NIIF_INFO;
        copy_str_to_wide_buf("To Do", &mut nid.szTip);
        copy_str_to_wide_buf(&title_owned, &mut nid.szInfoTitle);
        copy_str_to_wide_buf(&body_owned, &mut nid.szInfo);

        let added = Shell_NotifyIconW(NIM_ADD, &nid);
        if added == 0 {
            let _ = DestroyWindow(hwnd);
            let _ = tx.send(Err("Shell_NotifyIconW(NIM_ADD) 返回失败".to_string()));
            return;
        }

        let _ = tx.send(Ok(()));

        // Keep the temporary notify icon alive briefly so Windows completes Toast presentation
        std::thread::sleep(std::time::Duration::from_secs(7));
        let _ = Shell_NotifyIconW(NIM_DELETE, &nid);
        let _ = DestroyWindow(hwnd);
    });

    rx.recv()
        .map_err(|_| "Win32 通知线程异常退出".to_string())?
}

/// Sends a real native Windows 10/11 Action Center Toast notification
/// (works in both NSIS installed mode and Portable EXE mode without needing a browser).
#[cfg(target_os = "windows")]
pub fn send_windows_toast(title: &str, body: &str) -> Result<(), String> {
    use winrt_notification::{Duration, Sound, Toast};

    init_windows_aumid();

    let title_owned = title.to_string();
    let body_owned = body.to_string();

    // Run WinRT toast on a fresh worker thread so COM/WinRT apartment state never collides
    // with WebView2's STA UI thread.
    let winrt_result = std::thread::spawn(move || -> Result<(), String> {
        let primary = Toast::new(app_aumid())
            .title(&title_owned)
            .text1(&body_owned)
            .sound(Some(Sound::Reminder))
            .duration(Duration::Short)
            .show();

        if primary.is_ok() {
            return Ok(());
        }

        let fallback = Toast::new(Toast::POWERSHELL_APP_ID)
            .title(&title_owned)
            .text1(&body_owned)
            .sound(Some(Sound::Reminder))
            .duration(Duration::Short)
            .show();

        if fallback.is_ok() {
            return Ok(());
        }

        Err(format!(
            "WinRT primary={:?}, powershell={:?}",
            primary.err(),
            fallback.err()
        ))
    })
    .join()
    .map_err(|_| "WinRT 通知线程 panic".to_string())?;

    if winrt_result.is_ok() {
        return Ok(());
    }

    // Tier 3 fallback: Win32 Shell_NotifyIconW NIF_INFO balloon/toast
    match send_shell_notify_balloon(title, body) {
        Ok(()) => Ok(()),
        Err(balloon_err) => Err(format!(
            "Windows 原生通知发送失败（{}；回退通知也失败：{}）",
            winrt_result.unwrap_err(),
            balloon_err
        )),
    }
}

#[cfg(not(target_os = "windows"))]
pub fn send_windows_toast(_title: &str, _body: &str) -> Result<(), String> {
    Ok(())
}
