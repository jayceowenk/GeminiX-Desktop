# Contributing

Use a feature branch and a disposable workspace. Run the checks in README plus `npm run lint` and `cargo fmt --manifest-path src-tauri/Cargo.toml --check`. Format with Prettier and rustfmt.

For new tools, define the schema in src/core/agent, review capability defaults, implement Rust authorization, test schema validation and write rejection and success tests. Keep the mobile allowlist explicit. Include screenshots for UI changes with synthetic data only. Keep user-facing text free of em dashes. Submit focused commits under AGPL-3.0-only.
