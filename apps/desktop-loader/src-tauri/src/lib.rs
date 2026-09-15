use serde::Serialize;

#[derive(Serialize)]
struct RuntimeInfo {
    provider: &'static str,
    strategy: &'static str,
    translation_files_written: bool,
}

#[tauri::command]
fn runtime_info() -> RuntimeInfo {
    RuntimeInfo {
        provider: "LumaTL local provider",
        strategy: "renpy_memory_provider",
        translation_files_written: false,
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![runtime_info])
        .run(tauri::generate_context!())
        .expect("error while running LumaTL");
}
