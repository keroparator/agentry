//! Desktop notifications. Clicking a notification brings the window to the
//! front and tells the UI which tab to show (`notification-click` event).

use tauri::{AppHandle, Emitter, Manager};

#[tauri::command]
pub fn notify(app: AppHandle, tab: String, title: String, body: String) {
    std::thread::spawn(move || {
        let shown = notify_rust::Notification::new()
            .appname("Agentry")
            .summary(&title)
            .body(&body)
            .icon("agentry")
            .action("default", "Aç")
            .show();
        #[cfg(all(unix, not(target_os = "macos")))]
        if let Ok(handle) = shown {
            handle.wait_for_action(|action| {
                if action == "default" {
                    if let Some(w) = app.get_webview_window("main") {
                        let _ = w.unminimize();
                        let _ = w.show();
                        let _ = w.set_focus();
                    }
                    let _ = app.emit("notification-click", tab.clone());
                }
            });
        }
    });
}
