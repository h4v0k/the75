// the75 Desktop. The app itself is the web UI in desktop/ui (built into desktop/dist); this shell gives it a window,
// read-only access to the game clients' log folders (capabilities/), the clipboard, and links that open in the browser.
// Nothing here reads game memory or talks to the games.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::Manager;

fn main() {
    tauri::Builder::default()
        // One copy at a time: opening the app again brings the running one forward (two trackers would double-count).
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.show();
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        // Window size and position are remembered between launches (the overlays open only when asked).
        .plugin(tauri_plugin_window_state::Builder::default().with_denylist(&["overlay", "stream"]).build())
        .plugin(tauri_plugin_fs::init())
        // Folders the player picks in Settings (MTGO in CrossOver, a moved Arena install) stay readable after a restart.
        .plugin(tauri_plugin_persisted_scope::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init())
        // Closing the main window quits the app (the hidden overlay windows would otherwise keep it running without
        // its tracker). Closing an overlay only hides it.
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    window.app_handle().exit(0);
                } else {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running the75 Desktop");
}
