//! Where Agentry keeps its files.
//!
//! 0.2 "Kovan" uses its own config directory (`~/.config/agentry-kovan`) so it can
//! run next to the installed 0.1 without touching its data. On first start the
//! 0.1 group list is copied (read-only) from `~/.config/agentry`.

use std::path::PathBuf;

pub const APP_DIR: &str = "agentry-kovan";
const LEGACY_DIR: &str = "agentry";

pub fn config_dir() -> Result<PathBuf, String> {
    let dir = dirs::config_dir().ok_or("no config dir")?.join(APP_DIR);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

pub fn legacy_config_dir() -> Option<PathBuf> {
    dirs::config_dir().map(|d| d.join(LEGACY_DIR))
}

/// Private per-user runtime dir for the hook socket and generated agent settings.
pub fn runtime_dir() -> Result<PathBuf, String> {
    let base = dirs::runtime_dir().unwrap_or_else(std::env::temp_dir);
    let dir = base.join(APP_DIR);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
    }
    Ok(dir)
}

pub fn default_memory_dir() -> PathBuf {
    dirs::data_dir()
        .unwrap_or_else(|| dirs::home_dir().unwrap_or_default().join(".local/share"))
        .join("agentry")
        .join("memory")
}
