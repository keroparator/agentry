# Agentry

A desktop workspace for running multiple AI coding agents (Claude Code, Codex) and shells side by side.

**Status:** early MVP, Linux first.

## Features
- Launch `claude`, `codex` or a plain shell from inside the app
- Vertical tab bar on the left
- Collapsible tab groups, each bound to a project directory (saved to `~/.config/agentry/groups.json`)

## Planned
- Split panes and agent status indicators
- Shared memory, skills and MCP servers across agents
- Starting and talking to agents on remote servers

## Stack
Tauri 2 (Rust, `portable-pty`) + xterm.js (Vite + TypeScript).

## Development
```sh
npm install
npx tauri dev            # run in development
npx tauri build --no-bundle   # release binary at src-tauri/target/release/agentry
```

## License
MIT
