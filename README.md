# GeminiX Desktop

**Review a patch, run a scoped command, or pair your phone.** GeminiX is a Windows-first Tauri 2 workspace for Gemini with a local simulator and a Rust policy layer.

Apache-2.0 · React 19 · TypeScript · Tailwind CSS 4 · SQLite · com.geminix.desktop

## Start in Sandbox

Install Node 22.12+ with npm and stable Rust with Clippy and rustfmt. Follow [Tauri platform prerequisites](https://v2.tauri.app/start/prerequisites/). Windows release builds use MSVC, the C++ build tools, Windows SDK and WebView2. macOS needs Xcode command line tools. Linux needs WebKitGTK 4.1, Secret Service, D-Bus, GTK, AppIndicator and XCB. The CI file lists Ubuntu packages.

```sh
npm ci
npm run tauri dev
```

Leave permissions off on first launch and accept the disclosure. Choose **Propose a patch**, edit the path, approve the sample and check Audit Log. The simulator runs without a key. Browser-only preview via `npm run dev` keeps data in memory. Desktop-only operations require Tauri.

- **Command** streams Markdown, highlights code and displays tool calls. Drop a PNG, JPEG or WebP, or explicitly capture the main screen. Ctrl+Shift+G on Windows and Linux or Cmd+Shift+G on macOS opens Spotlight. Enter forwards the draft to Command.
- **Playbooks** chains instructions with previous findings. Pick a starter, edit its steps, then add context and press Enter. Provide a log path for triage or attach a screenshot for a bug report. Check additional roots for daily summaries.
- **Workspaces** approves a directory with a native picker. Relative tool paths use forward slashes.
- **Mobile Bridge & MCP** pairs a mobile client or discovers tools on a trusted executable or HTTPS server. Read the [bridge guide](docs/MOBILE_BRIDGE_GUIDE.md).
- **Audit Log** searches by target and filters by tool. Exports use the visible rows.
- **Settings** controls permissions, the model, Sandbox, blocked command phrases and timeout.

## Bring your own key

Create a Gemini API key in [Google AI Studio](https://aistudio.google.com/apikey). In Settings, store it and choose a model available to your account that supports streaming and function calling. Disable Force Sandbox and save. The native credential store supplies the key to the JavaScript SDK in memory. Remove it in Settings to return to Sandbox. Never paste credentials into chat.

## Architecture

```mermaid
flowchart LR
  Q[Spotlight] -->|draft only| W[React workspace]
  W <--> G[Google Gen AI SDK]
  W <--> S[Offline simulator]
  W --> A[Approval card]
  A --> R[Rust policy and native confirmation]
  R --> F[Scoped files and terminal]
  R --> C[Clipboard, screen and launcher]
  R --> M[External MCP client]
  R --> D[(SQLite)]
  R <--> K[OS credential store]
  P[GeminiX Mobile] <-->|Pair and bearer-authenticated MCP| B[Axum bridge]
  B --> R
```

## Boundaries

The simulator fabricates agent calls. Explicit clipboard and capture buttons, credential changes, workspace selection and the optional bridge still perform real actions. Review native prompts. Only approve trusted folders and servers. Keep the bridge disabled on untrusted networks.

The Rust layer rejects traversal, symlinks and Windows reparse points in direct tool paths. Text operations have a 512 KiB cap. Search honors ignore files and caps results at 100. Moves use same-filesystem hard links and require an existing destination directory. Opening documents is limited to common text, image and PDF extensions.

Terminal strings use a fixed allowlist and a configurable substring denylist. PowerShell supports pwd, ls, dir, Get-Location and Get-ChildItem. CMD supports dir. Bash and Zsh support pwd, ls and ls -la. Git history uses a direct git log -10 --oneline invocation with Git at its standard installation path. No arbitrary shell scripts. See [security boundaries](SECURITY.md) and [privacy](docs/PRIVACY_POLICY.md).

## Build and release

```sh
npm run typecheck
npm run test
npm run build
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
npm run tauri build
```

Bundles land under `src-tauri/target/release/bundle`. Build on each target OS. See [release checklist](docs/RELEASE.md) for signing, updater metadata and installer verification. This is a development build pending signed platform and interoperability tests. Contributions are welcome under [CONTRIBUTING.md](CONTRIBUTING.md).
