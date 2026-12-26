# Desktop 1.0 architecture and gap matrix

Baseline 5cfdf82. Tauri 2 loads React 19 through Vite. Tailwind 4 and style.css own the obsidian theme. The main webview can call control, execute and cancel. Quick can only submit a draft. Rust checks window identity again. The updater verifies version-bound signatures. GitHub runs desktop-ci, candidate packaging and a separate credential-based draft workflow.

| Area | Existing behavior | Gap and intended owner |
| --- | --- | --- |
| Command | React state, real Gen AI SDK, simulated fallback, parallel calls processed sequentially | Remove demo and browser simulation. Agent core manages stream, abort, retries, history budget, native function replies and continuation. |
| Settings | Credential manager, permission flags, root list | Bind one active root in Rust. Encrypted passphrase fallback. UI handles model, shortcut and consent. |
| Tools | Canonical paths, small command allowlist, native confirmations, text channels | Registry validates inputs. Native tools bound searches, preview and commit identical edits, guard undo and process lifetime. UI serializes approvals. |
| Storage | SQLite state blobs, roots, append-only audit, single replaceable history | Store threads, events, snapshots and memories under project scope. Keep credentials out of project data. |
| MCP | Axum mobile bridge, one-shot rmcp client, simulated discovery | Keep bridge isolated. Manage persisted profiles and live clients separately. Translate schemas into namespaced functions. |
| Vision | Main display capture and fixed global shortcut | Explicit attachment, permission guidance and configurable registration. |

## Boundaries

React owns presentation, transient attachments, consent interaction and cancellation. The orchestrator treats model arguments, files and remote results as data. Tool events carry started, awaiting_approval, stdout, stderr, completed, failed or cancelled. Native code owns authorization boundaries, credentials, canonical paths, subprocesses and app-data. A workspace is a user-selected directory, never a model argument. Terminal programs and external servers are trusted software with the user's OS privileges. Only enable them for trusted projects. A working directory alone cannot sandbox arbitrary programs.
