//! Persists tab groups and app settings under ~/.config/agentry-0.2/.
//! Open tabs are saved to session.json so they can be reopened after a
//! restart; each agent tab continues its own conversation (see notes.md).

use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::paths;

fn groups_path() -> Result<PathBuf, String> {
    Ok(paths::config_dir()?.join("groups.json"))
}

fn write_atomic(path: &PathBuf, text: &str) -> Result<(), String> {
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(tmp, path).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn load_groups() -> Result<serde_json::Value, String> {
    let path = groups_path()?;
    let text = std::fs::read_to_string(&path).or_else(|_| {
        // First start of 0.2: start from the 0.1 groups (read-only copy).
        paths::legacy_config_dir()
            .map(|d| std::fs::read_to_string(d.join("groups.json")))
            .unwrap_or_else(|| Ok(String::new()))
    });
    match text {
        Ok(t) if !t.trim().is_empty() => serde_json::from_str(&t).map_err(|e| e.to_string()),
        _ => Ok(serde_json::json!([])),
    }
}

#[tauri::command]
pub fn save_groups(groups: serde_json::Value) -> Result<(), String> {
    let text = serde_json::to_string_pretty(&groups).map_err(|e| e.to_string())?;
    write_atomic(&groups_path()?, &text)
}

#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// Shared memory folder; empty = default (~/.local/share/agentry/memory).
    pub memory_dir: String,
}

fn settings_path() -> Result<PathBuf, String> {
    Ok(paths::config_dir()?.join("settings.json"))
}

pub fn read_settings() -> Settings {
    settings_path()
        .ok()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

pub fn memory_dir() -> PathBuf {
    let s = read_settings();
    if s.memory_dir.trim().is_empty() {
        paths::default_memory_dir()
    } else {
        PathBuf::from(s.memory_dir)
    }
}

#[tauri::command]
pub fn get_memory_dir() -> String {
    memory_dir().to_string_lossy().into_owned()
}

#[tauri::command]
pub fn set_memory_dir(dir: String) -> Result<String, String> {
    let mut s = read_settings();
    s.memory_dir = dir;
    let text = serde_json::to_string_pretty(&s).map_err(|e| e.to_string())?;
    write_atomic(&settings_path()?, &text)?;
    Ok(get_memory_dir())
}

fn session_path() -> Result<PathBuf, String> {
    Ok(paths::config_dir()?.join("session.json"))
}

/// Open tabs, layout and recently closed conversations (written by the UI).
#[tauri::command]
pub fn load_session() -> serde_json::Value {
    session_path()
        .ok()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or(serde_json::Value::Null)
}

#[tauri::command]
pub fn save_session(session: serde_json::Value) -> Result<(), String> {
    let text = serde_json::to_string_pretty(&session).map_err(|e| e.to_string())?;
    write_atomic(&session_path()?, &text)
}
