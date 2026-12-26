# Desktop 1.0 local verification

Windows x64, Rust GNU toolchain, Node 26.13.0. The baseline was 5cfdf82. Tests exercise temporary projects. Frontend tests use jsdom, test doubles for the Tauri boundary, a mocked SDK iterator and a separate HTTP SSE fixture consumed by the real SDK. A local Node stdio server verifies rmcp discovery, invocation and revocation.

| Phase | Frontend tests | Rust tests | Debug desktop build |
| --- | ---: | ---: | --- |
| 0. Baseline | 6 | 10 | Pass |
| 1. Agent | 8 | 10 | Pass |
| 2. Files and processes | 8 | 11 | Pass |
| 3. Persistence | 8 | 12 | Pass |
| 4. MCP | 9 | 13 | Pass |
| 5. Spotlight and capture | 9 | 13 | Pass |
| 6. Hardening | 15 | 18 | Pass |

These commands passed in every phase. The lint script initially checked Prettier formatting. Phase 6 adds ESLint with zero warnings allowed and TypeScript promise checks.

```sh
npm run typecheck
npm run lint
npm run test
npm run build
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
npm run tauri build -- --debug --no-bundle
```

The optimized command `npm run tauri build -- --no-bundle` passed. A standalone copy of the GNU executable initially failed to start without WebView2Loader.dll. The corrected ZIP contains both files. After extraction, the GeminiX Desktop window responded and closed with exit code 0. Keep the files together and install the WebView2 runtime.

The full `npm run tauri build` command passed and created unsigned x64 MSI and NSIS installers. Both generated installer definitions contain WebView2Loader.dll. The installers were not run on this machine.

## Five acceptance checks

Use a disposable project with a trusted npm build script. Set a Gemini API key and the necessary tool permissions. Check Audit Log after each action.

1. **Chat.** Ask for a short Markdown plan, watch streaming, then ask a follow-up. Open a new chat and switch back to verify persistence.
2. **Diff.** Ask to create `review.txt` containing `hello`. Confirm the file is absent until approval. Approve Once, inspect the file, expand the change, choose Undo and confirm removal.
3. **Terminal.** Request `npm run build` in a project with a long build. Review command and directory, approve, watch the drawer and press Stop. Check that child processes exit.
4. **MCP.** Follow the [local echo setup](../README.md#mcp-profiles). Approve discovery, ask Gemini to echo a short phrase, deny once with feedback, then request and approve a new call. Disable the server.
5. **Spotlight and vision.** Use Ctrl+Shift+G or Cmd+Shift+G. Enter a draft, choose Attach Screen or Active Window, confirm the capture, check for private information and send only if appropriate.

The checks above are for manual sign-off. No live Google account, physical screen capture, external HTTPS server, real phone, macOS or Linux session was used for this local pass. The native startup check does not exercise every OS prompt. Run the target platform CI, test installation and upgrades in clean accounts and complete signing checks before publishing.
