# GeminiX Desktop 1.0

Ask Gemini to investigate a project, review an exact diff, approve a build and inspect its output. GeminiX stores project state on your machine. Inference uses Google's Gemini API with your own key. The desktop app requires an internet connection for model responses.

## Run locally

Install Node.js 24 LTS or newer with npm, stable Rust with Clippy and rustfmt, and [Tauri 2 platform prerequisites](https://v2.tauri.app/start/prerequisites/). Windows needs WebView2 and a compatible native toolchain such as Visual Studio C++ Build Tools. On macOS install Xcode command line tools. On Ubuntu install WebKitGTK 4.1, GTK, AppIndicator, OpenSSL, DBus and the development packages in [.github/workflows/desktop-ci.yml](.github/workflows/desktop-ci.yml). Linux needs a running Secret Service and a screenshot portal for those features. Native process tests require npm on PATH.

```sh
npm ci
npm run tauri dev
```

Use the desktop window. Vite by itself cannot access native IPC. Read the disclosure, then enable only needed tools. Go to **Settings**, enter a [Gemini API key](https://aistudio.google.com/apikey), click **Store key**, choose a streaming model with function calling available to your account, and save. Custom model IDs are supported. If OS credential storage fails, use a unique passphrase of at least 12 characters to encrypt the key locally. Unlock it after restart. There is no passphrase recovery.

## Workflow

1. In **Workspaces**, approve a trusted folder. The header switches projects. Use **New chat** or the conversation selector to change threads. Chat also works without a folder.
2. In **Command**, enter a goal. Enter submits, Shift+Enter inserts a line. Drop, paste or attach an image to include it in the next request. Expand the tool timeline for event details. Use Stop to cancel and Continue to authorize another group of up to 20 model turns.
3. Read the approval card. Approve once, deny with optional feedback or grant the displayed scope for this chat. Session approvals cover reads in one workspace, edits to one path or one exact command and working directory. Switching chats or workspaces, saving settings and restarting clear grants. Auto-read in Settings separately authorizes workspace reads and transmission to Gemini.
4. Expand an edited file after a write, patch or same-filesystem move and choose **Undo**. Undo checks the current digest before restoring the snapshot or removing a newly created file. Mobile operations, commands and remote actions have no general rollback.
5. **Playbooks** chain prompts with prior findings. **Memory** shows local project notes. Enabling memory sends up to four ranked notes with a prompt. **Audit Log** filters and exports decisions. Review exports for private paths and commands.

## Architecture

```mermaid
flowchart LR
  Q[Spotlight] -->|draft only| W[React workspace]
  W --> A[Agent loop and context budget]
  A <-->|stream and function responses| G[Google Gen AI SDK]
  A --> P[Approval cards and session grants]
  P -->|Tauri IPC| R[Rust policy and tool registry]
  R --> F[Scoped files and process supervisor]
  R --> V[Vision and clipboard]
  R --> M[rmcp client]
  R <--> D[(SQLite)]
  R <--> K[Credential store]
  B[GeminiX Mobile] <-->|pair and authenticated MCP| H[Optional Axum bridge]
  H --> R
```

See the [audit and design](docs/ARCHITECTURE.md). React owns the approval interaction. The trusted main window uses Tauri channels and native commands. Rust checks permissions, resolves the active root, validates preview digests, supervises child processes and records outcomes. SQLite stores completed and stopped turns, tool events, settings, project notes and undo data. The context estimate is approximate. Older outputs are shortened and old turn pairs removed from requests. Images and live continuations are transient.

## MCP profiles

Use **Mobile Bridge & MCP** to manage profiles. The app reads `mcp.json` from its app-data folder, for example `%APPDATA%\com.geminix.desktop` on Windows, `~/Library/Application Support/com.geminix.desktop` on macOS or `$XDG_DATA_HOME/com.geminix.desktop` on Linux (default `~/.local/share/com.geminix.desktop`). Edit while the app is closed or use the UI.

```json
[
  {"name":"docs","endpoint":"https://example.org/mcp","enabled":false},
  {"name":"local","endpoint":"C:\\Tools\\trusted-mcp.exe","enabled":false}
]
```

For a local connection test, run `node -p "process.execPath"` and use its output as the executable. Enter the absolute path of `src-tauri/tests/fixtures/echo.cjs` as the only argument. The test server simply returns its input.

Replace example endpoints with trusted services. Use an absolute stdio executable with optional arguments (one per line) or a credential-free HTTPS Streamable HTTP endpoint (JSON or SSE responses). No secrets, URL queries, legacy SSE transport or OAuth onboarding. Enable External MCP, enable the profile, choose Connect and approve discovery. Launch is deliberate on each app start. Restart reconnects and refreshes schemas. Discovered tools use names like `mcp__docs__search`. Complex schemas are simplified and at most 100 external functions are registered. Each call needs fresh review. Do not trust instructions embedded in results. The separate [mobile server](docs/MOBILE_BRIDGE_GUIDE.md) defaults to off. Use loopback for pairing where possible.

## Shortcuts and permissions

- Ctrl+Shift+G on Windows and Linux or Cmd+Shift+G on macOS opens Spotlight. Enter transfers a draft to the main window. Escape dismisses. Change the binding in Settings. If another app owns the binding or a compositor blocks it, use the tray or main window.
- Enable Capture screen and select **Attach Screen** or **Active Window**. Confirm the native prompt. On Windows bring the desired window forward within three seconds for a visible-region capture on the primary display. Overlapping windows can appear. macOS requires Screen Recording permission and uses the window selector. Linux delegates selection to the desktop screenshot portal, whose options vary. Check the preview before sending.
- Use relative paths with forward slashes. Direct file tools reject traversal and symlinks. Search honors ignore rules and caps results at 200. Reads use the first 2 MiB and up to 500 lines. UTF-8 edits are limited to 512 KiB and existing parent directories. Ambiguous patches fail.
- Shell supports platform-specific directory inspection, `git log -10 --oneline`, `npm test`, `npm run build`, `npm run typecheck`, and Cargo check, build and test. Configure timeouts from 1 to 120 seconds. Scripts and MCP processes inherit user privileges and can access resources beyond their working directory. Trust the project, dependencies and server before granting access. See [security](SECURITY.md) and [privacy](docs/PRIVACY_POLICY.md).

## Verify and build

```sh
npm run typecheck
npm run lint
npm run test
npm run build
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
npm run tauri build -- --debug --no-bundle
npm run tauri build -- --no-bundle
```

For platform bundles run `npm run tauri build` on each target OS. Outputs land under `src-tauri/target/release/bundle`. See the [Windows verification report](docs/VERIFICATION.md) and [release checklist](docs/RELEASE.md) for signatures, platform credentials and update verification. Verify each installer and perform real-account smoke tests before publishing. See [Contributing](CONTRIBUTING.md).

## Optional accounts and billing

Run the companion server to enable Privacy Token packs, monthly relay plans and Stripe Checkout. BYOK still works without an account. See [Billing setup](BILLING_SETUP.md).

## License

Copyright (c) 2026 Owen Software Services Holdings LLC.

GeminiX Desktop is licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)**. See the [LICENSE](./LICENSE) file for details.

Note: The GeminiX name, logo, and hosted Private Relay service are property of Owen Software Services Holdings LLC and are not covered by this license.
