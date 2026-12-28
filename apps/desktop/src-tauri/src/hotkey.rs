use std::sync::mpsc;

/// Spawns a dedicated Windows message-loop thread that registers a global hotkey
/// (`Ctrl + Alt + D`, with fallback `Ctrl + Alt + T`) to toggle Desktop Stick Mode from anywhere.
/// Returns the human-readable shortcut label that was successfully registered.
#[cfg(target_os = "windows")]
pub fn start_global_hotkey_listener<F>(on_toggle: F) -> &'static str
where
    F: Fn() + Send + 'static,
{
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        RegisterHotKey, MOD_ALT, MOD_CONTROL, MOD_NOREPEAT,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetMessageW, MSG, WM_HOTKEY};

    let (tx, rx) = mpsc::channel::<&'static str>();

    std::thread::spawn(move || {
        const HOTKEY_ID: i32 = 1;
        let mods = MOD_CONTROL | MOD_ALT | MOD_NOREPEAT;

        let label = unsafe {
            if RegisterHotKey(core::ptr::null_mut(), HOTKEY_ID, mods, 'D' as u32) != 0 {
                "Ctrl+Alt+D"
            } else if RegisterHotKey(core::ptr::null_mut(), HOTKEY_ID, mods, 'T' as u32) != 0 {
                "Ctrl+Alt+T"
            } else {
                ""
            }
        };

        let _ = tx.send(label);
        if label.is_empty() {
            return;
        }

        let mut msg: MSG = unsafe { core::mem::zeroed() };
        loop {
            let ret = unsafe { GetMessageW(&mut msg, core::ptr::null_mut(), 0, 0) };
            if ret <= 0 {
                break;
            }
            if msg.message == WM_HOTKEY && msg.wParam == HOTKEY_ID as usize {
                on_toggle();
            }
        }
    });

    rx.recv().unwrap_or("Ctrl+Alt+D")
}

#[cfg(not(target_os = "windows"))]
pub fn start_global_hotkey_listener<F>(_on_toggle: F) -> &'static str
where
    F: Fn() + Send + 'static,
{
    "Ctrl+Alt+D"
}
