mod hooks;
mod memory;
mod notify;
mod paths;
mod pty;
mod store;
mod usage;

use tauri::Manager;

/// `agentry hook <event>`: called by agent hooks; forwards and exits.
pub fn hook_client(args: &[String]) {
    hooks::client(args)
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(pty::PtyManager::default())
        .setup(|app| {
            let info = hooks::start(app.handle().clone())?;
            app.manage(info);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            pty::pty_spawn,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_kill,
            pty::pty_conversation,
            pty::pty_cwd,
            store::load_groups,
            store::save_groups,
            store::load_session,
            store::save_session,
            store::get_memory_dir,
            store::set_memory_dir,
            notify::notify,
            usage::usage_read,
        ])
        .run(tauri::generate_context!())
        .expect("error while running agentry");
}
