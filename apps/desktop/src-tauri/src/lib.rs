#[tauri::command]
fn app_platform() -> &'static str {
    std::env::consts::OS
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![app_platform])
        .run(tauri::generate_context!())
        .expect("error while running ms-todo-clone desktop application");
}
