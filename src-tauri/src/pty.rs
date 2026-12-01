//! PTY session management. Each tab in the UI owns one session here.
//! This module knows nothing about the UI; it only spawns processes in a
//! pseudo-terminal and streams their output over a Tauri channel.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

use base64::Engine;
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use tauri::ipc::Channel;
use tauri::State;

use crate::hooks::{self, HookInfo};
use crate::memory;

struct Session {
    writer: Box<dyn Write + Send>,
    master: Box<dyn MasterPty + Send>,
    child: Box<dyn Child + Send + Sync>,
}

#[derive(Default)]
pub struct PtyManager {
    next_id: AtomicU32,
    sessions: Arc<Mutex<HashMap<u32, Session>>>,
}

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum PtyEvent {
    /// Base64-encoded raw bytes (avoids breaking UTF-8 at chunk boundaries).
    Output { data: String },
    Exit,
}

fn user_shell() -> String {
    std::env::var("SHELL").unwrap_or_else(|_| "/bin/bash".into())
}

/// Program + arguments for an agent tab. `memory` adds the shared-memory
/// instruction through the agent's own per-session option.
fn agent_argv(kind: &str, hooks: &HookInfo, memory: bool) -> Result<Vec<String>, String> {
    let mem = if memory { Some(memory::ensure()?) } else { None };
    let mut argv: Vec<String> = Vec::new();
    match kind {
        "claude" => {
            argv.extend(["claude".into(), "--settings".into(), hooks.claude_settings.to_string_lossy().into_owned()]);
            if let Some(dir) = &mem {
                argv.extend([
                    "--add-dir".into(),
                    dir.to_string_lossy().into_owned(),
                    "--append-system-prompt".into(),
                    memory::instruction(dir),
                ]);
            }
        }
        "codex" => {
            argv.extend(["codex".into(), "-c".into(), format!("notify={}", hooks::codex_notify_toml())]);
            if let Some(dir) = &mem {
                argv.extend([
                    "--add-dir".into(),
                    dir.to_string_lossy().into_owned(),
                    "-c".into(),
                    format!("developer_instructions={}", hooks::toml_str(&memory::instruction(dir))),
                ]);
            }
        }
        // Gemini tabs run the Antigravity CLI (`agy`): the old `gemini` CLI no
        // longer signs in for personal accounts (checked 2 Dec 2026).
        "gemini" => {
            argv.push("agy".into());
            if let Some(dir) = &mem {
                argv.extend([
                    "--add-dir".into(),
                    dir.to_string_lossy().into_owned(),
                    "--prompt-interactive".into(),
                    memory::first_prompt(dir),
                ]);
            }
        }
        other => return Err(format!("unknown tab kind: {other}")),
    }
    Ok(argv)
}

/// Builds the command for a tab kind. Agents run through an interactive login
/// shell so the user's PATH (e.g. ~/.local/bin) is available even when the app
/// is launched from a desktop menu. When the agent exits, the tab falls back to
/// a normal shell instead of disappearing. Agent arguments are passed as
/// positional parameters ("$@"), so they never need shell quoting.
fn build_command(kind: &str, hooks: &HookInfo, memory: bool) -> Result<CommandBuilder, String> {
    let shell = user_shell();
    let mut cmd = CommandBuilder::new(&shell);
    if kind == "shell" {
        cmd.arg("-l");
    } else {
        let argv = agent_argv(kind, hooks, memory)?;
        cmd.args(["-l", "-i", "-c", "\"$@\"; exec \"$SHELL\" -l", "agentry"]);
        cmd.args(argv);
    }
    cmd.env("SHELL", &shell);
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    cmd.env("TERM_PROGRAM", "agentry");
    Ok(cmd)
}

#[tauri::command]
pub fn pty_spawn(
    state: State<'_, PtyManager>,
    hooks: State<'_, HookInfo>,
    kind: String,
    cwd: Option<String>,
    tab_id: String,
    memory: bool,
    cols: u16,
    rows: u16,
    on_event: Channel<PtyEvent>,
) -> Result<u32, String> {
    let pair = native_pty_system()
        .openpty(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 })
        .map_err(|e| e.to_string())?;

    let mut cmd = build_command(&kind, &hooks, memory)?;
    cmd.env("AGENTRY_TAB_ID", &tab_id);
    cmd.env("AGENTRY_SOCK", hooks.sock.to_string_lossy().as_ref());
    let dir = cwd
        .filter(|d| std::path::Path::new(d).is_dir())
        .or_else(|| dirs::home_dir().map(|h| h.to_string_lossy().into_owned()));
    if let Some(dir) = dir {
        cmd.cwd(dir);
    }

    let child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
    drop(pair.slave);

    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;

    let id = state.next_id.fetch_add(1, Ordering::Relaxed) + 1;
    state
        .sessions
        .lock()
        .unwrap()
        .insert(id, Session { writer, master: pair.master, child });

    let sessions = state.sessions.clone();
    std::thread::spawn(move || {
        let engine = base64::engine::general_purpose::STANDARD;
        let mut buf = [0u8; 16 * 1024];
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let data = engine.encode(&buf[..n]);
                    if on_event.send(PtyEvent::Output { data }).is_err() {
                        break;
                    }
                }
            }
        }
        if let Some(mut s) = sessions.lock().unwrap().remove(&id) {
            let _ = s.child.wait();
        }
        let _ = on_event.send(PtyEvent::Exit);
    });

    Ok(id)
}

#[tauri::command]
pub fn pty_write(state: State<'_, PtyManager>, id: u32, data: String) -> Result<(), String> {
    let mut sessions = state.sessions.lock().unwrap();
    let s = sessions.get_mut(&id).ok_or("no such session")?;
    s.writer.write_all(data.as_bytes()).map_err(|e| e.to_string())?;
    s.writer.flush().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pty_resize(state: State<'_, PtyManager>, id: u32, cols: u16, rows: u16) -> Result<(), String> {
    let sessions = state.sessions.lock().unwrap();
    let s = sessions.get(&id).ok_or("no such session")?;
    s.master
        .resize(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 })
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pty_kill(state: State<'_, PtyManager>, id: u32) -> Result<(), String> {
    if let Some(s) = state.sessions.lock().unwrap().get_mut(&id) {
        let _ = s.child.kill();
    }
    Ok(())
}
