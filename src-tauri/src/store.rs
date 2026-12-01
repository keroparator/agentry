//! Persists tab groups (name + directory) to ~/.config/agentry/groups.json.
//! Running tabs are intentionally not persisted (see notes.md).

use std::path::PathBuf;

fn groups_path() -> Result<PathBuf, String> {
    let dir = dirs::config_dir().ok_or("no config dir")?.join("agentry");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("groups.json"))
}

#[tauri::command]
pub fn load_groups() -> Result<serde_json::Value, String> {
    let path = groups_path()?;
    match std::fs::read_to_string(&path) {
        Ok(text) => serde_json::from_str(&text).map_err(|e| e.to_string()),
        Err(_) => Ok(serde_json::json!([])),
    }
}

#[tauri::command]
pub fn save_groups(groups: serde_json::Value) -> Result<(), String> {
    let path = groups_path()?;
    let text = serde_json::to_string_pretty(&groups).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(tmp, path).map_err(|e| e.to_string())
}
