/// Sends a real native Windows 10/11 Action Center Toast notification
/// (works in both NSIS installed mode and Portable EXE mode without needing a browser).
#[cfg(target_os = "windows")]
pub fn send_windows_toast(title: &str, body: &str) -> Result<(), String> {
    use winrt_notification::{Duration, Sound, Toast};

    // Using POWERSHELL_APP_ID ensures Windows 10/11 always delivers the Toast banner
    // even when running as a standalone Portable .exe without a registered Start Menu AUMID.
    Toast::new(Toast::POWERSHELL_APP_ID)
        .title(title)
        .text1(body)
        .sound(Some(Sound::Reminder))
        .duration(Duration::Short)
        .show()
        .map_err(|e| format!("Windows 通知发送失败: {e:?}"))
}

#[cfg(not(target_os = "windows"))]
pub fn send_windows_toast(_title: &str, _body: &str) -> Result<(), String> {
    Ok(())
}
