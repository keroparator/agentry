//! Shared memory: one folder all agents share. A tab started "with memory"
//! gets a short instruction (through the agent's own per-session option) to
//! read MEMORY.md first and write durable learnings back. User files such as
//! CLAUDE.md / AGENTS.md / GEMINI.md are never touched.

use std::path::{Path, PathBuf};

use crate::store;

const INDEX_TEMPLATE: &str = "# Shared memory\n\n\
Index of the topic files in this folder. One line per file: `- [Title](file.md): what it holds`.\n\n";

/// Ensures the memory folder and its MEMORY.md index exist.
pub fn ensure() -> Result<PathBuf, String> {
    let dir = store::memory_dir();
    std::fs::create_dir_all(&dir).map_err(|e| format!("memory dir: {e}"))?;
    let index = dir.join("MEMORY.md");
    if !index.exists() {
        std::fs::write(&index, INDEX_TEMPLATE).map_err(|e| format!("MEMORY.md: {e}"))?;
    }
    Ok(dir)
}

pub fn instruction(dir: &Path) -> String {
    let d = dir.to_string_lossy();
    format!(
        "Shared memory (Agentry): {d}\n\
- At the start, read {d}/MEMORY.md (an index of topic files) and open the topic files relevant to the task.\n\
- When a durable decision, preference or learning comes up, write it as a short bullet into the matching topic file in that folder (create a new .md file if none fits) and keep MEMORY.md up to date, one line per file.\n\
- Do not record ordinary chat, temporary details or secrets (passwords, tokens, keys).\n\
- This is the only memory instruction from Agentry; the user's own instruction files stay as they are."
    )
}

/// Short first prompt for agents that have no system-prompt option (Antigravity).
pub fn first_prompt(dir: &Path) -> String {
    format!(
        "{}\n\nRead MEMORY.md now, reply with one short line saying what you found, then wait for my request.",
        instruction(dir)
    )
}
