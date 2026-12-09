//! Agent status hooks.
//!
//! Each PTY gets `AGENTRY_TAB_ID` and `AGENTRY_SOCK` in its environment. Agents
//! are started with per-session hook settings that run `agentry hook <event>`
//! (this same binary). The hook client forwards the event to the app over a
//! Unix socket and exits immediately; it never blocks or fails the agent.
//!
//! Events: `prompt` / `tool` (working), `notification` (needs input),
//! `stop` (turn finished), `codex-notify` (Codex turn finished).

use std::io::{BufRead, BufReader, Read, Write};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::PathBuf;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

use crate::paths;

#[derive(Serialize, Deserialize, Clone)]
pub struct HookMsg {
    pub tab: String,
    pub event: String,
    #[serde(default)]
    pub payload: String,
}

#[derive(Serialize, Clone)]
pub struct AgentEvent {
    pub tab: String,
    pub event: String,
    /// Short human-readable text from the agent (e.g. the permission question).
    pub message: Option<String>,
    /// The agent's conversation id when the hook payload carries it
    /// (Claude `session_id`, Codex `thread-id`); it changes on /clear etc.
    pub conversation: Option<String>,
}

pub struct HookInfo {
    pub sock: PathBuf,
    pub claude_settings: PathBuf,
}

fn exe_path() -> String {
    std::env::current_exe()
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_else(|_| "agentry".into())
}

fn sh_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', r"'\''"))
}

/// Command line an agent runs for a hook event.
pub fn hook_command(event: &str) -> String {
    format!("{} hook {}", sh_quote(&exe_path()), event)
}

/// Codex `notify` value (TOML array): exe, "hook", "codex-notify"; Codex appends the JSON.
pub fn codex_notify_toml() -> String {
    format!("[{},\"hook\",\"codex-notify\"]", toml_str(&exe_path()))
}

pub fn toml_str(s: &str) -> String {
    let mut out = String::from("\"");
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn claude_settings_json() -> serde_json::Value {
    let entry = |event: &str| serde_json::json!([{ "hooks": [{ "type": "command", "command": hook_command(event), "timeout": 5 }] }]);
    let tool_entry = serde_json::json!([{ "matcher": "*", "hooks": [{ "type": "command", "command": hook_command("tool"), "timeout": 5 }] }]);
    serde_json::json!({
        "hooks": {
            "UserPromptSubmit": entry("prompt"),
            "PostToolUse": tool_entry,
            "Notification": entry("notification"),
            "Stop": entry("stop"),
        }
    })
}

/// Starts the socket listener and writes the Claude hook settings file.
pub fn start(app: AppHandle) -> Result<HookInfo, String> {
    let dir = paths::runtime_dir()?;
    let sock = dir.join(format!("hook-{}.sock", std::process::id()));
    let _ = std::fs::remove_file(&sock);
    let listener = UnixListener::bind(&sock).map_err(|e| e.to_string())?;

    let claude_settings = dir.join(format!("claude-settings-{}.json", std::process::id()));
    std::fs::write(&claude_settings, claude_settings_json().to_string()).map_err(|e| e.to_string())?;

    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let app = app.clone();
            std::thread::spawn(move || handle_conn(app, stream));
        }
    });
    Ok(HookInfo { sock, claude_settings })
}

fn handle_conn(app: AppHandle, stream: UnixStream) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let mut line = String::new();
    if BufReader::new(stream.take(256 * 1024)).read_line(&mut line).is_err() {
        return;
    }
    let Ok(msg) = serde_json::from_str::<HookMsg>(&line) else { return };
    let message = extract_message(&msg.event, &msg.payload);
    let conversation = extract_conversation(&msg.payload);
    let _ = app.emit("agent-event", AgentEvent { tab: msg.tab, event: msg.event, message, conversation });
}

fn extract_conversation(payload: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(payload).ok()?;
    let id = v.get("session_id").or_else(|| v.get("thread-id"))?.as_str()?;
    (!id.is_empty() && id.len() <= 64).then(|| id.to_string())
}

fn extract_message(event: &str, payload: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(payload).ok()?;
    let text = match event {
        "notification" => v.get("message").and_then(|m| m.as_str()).map(str::to_string),
        "stop" => v.get("last_assistant_message").and_then(|m| m.as_str()).map(str::to_string),
        "codex-notify" => v
            .get("last-assistant-message")
            .and_then(|m| m.as_str())
            .map(str::to_string),
        _ => None,
    }?;
    let one_line: String = text.split_whitespace().collect::<Vec<_>>().join(" ");
    Some(one_line.chars().take(160).collect())
}

/// `agentry hook <event> [json]`: forward to the app and exit. Always exits 0.
pub fn client(args: &[String]) {
    let (Ok(tab), Ok(sock)) = (std::env::var("AGENTRY_TAB_ID"), std::env::var("AGENTRY_SOCK")) else {
        return;
    };
    let event = args.first().cloned().unwrap_or_default();
    // Codex passes the JSON as an argument; Claude-style hooks send it on stdin.
    let payload = match args.get(1) {
        Some(p) => p.clone(),
        None => {
            let mut buf = String::new();
            let _ = std::io::stdin().take(256 * 1024).read_to_string(&mut buf);
            buf
        }
    };
    let msg = HookMsg { tab, event, payload };
    if let Ok(mut s) = UnixStream::connect(sock) {
        let _ = s.set_write_timeout(Some(Duration::from_secs(1)));
        if let Ok(mut text) = serde_json::to_string(&msg) {
            text.push('\n');
            let _ = s.write_all(text.as_bytes());
        }
    }
}
