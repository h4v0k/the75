// the75 Desktop. The app itself is the web UI in desktop/ui (built into desktop/dist); this shell gives it a window,
// read-only access to the game clients' log folders (capabilities/), the clipboard, and links that open in the browser.
// Nothing here reads game memory or talks to the games.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tauri::Builder::default()
        // Window size and position are remembered between launches (not the overlay's: it opens only during a game).
        .plugin(tauri_plugin_window_state::Builder::default().with_denylist(&["overlay"]).build())
        .plugin(tauri_plugin_fs::init())
        // Folders the player picks in Settings (MTGO in CrossOver, a moved Arena install) stay readable after a restart.
        .plugin(tauri_plugin_persisted_scope::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init())
        .run(tauri::generate_context!())
        .expect("error while running the75 Desktop");
}
