# Security

Report vulnerabilities privately through the repository's GitHub security advisories. Include platform, version, impact and minimal reproduction using disposable files. Withhold API keys, bearer tokens, QR codes and private workspaces. Enable private reporting before public launch.

## Trust assumptions

- The local account, app binaries and webview are trusted. Keep the operating system updated. Spotlight has a separate capability file and only forwards text. The main webview receives a Gemini key in memory to use the official SDK.
- SQLite triggers reject audit updates and deletes. An administrator or process able to replace the database can alter the record. Logs are append-only within the application. No tamper-proof storage is claimed.
- Canonicalization and prefix checks do not prevent all races if another process can swap directory entries during an operation. Use private, trusted folders. Avoid shared writable roots, mounted subtrees, hard links to sensitive files, and repositories with untrusted Git configuration. Git can consult repository-specific references and configuration.
- Shell commands run with the user's privileges, a cleared environment and a fixed command vocabulary. There is no general OS sandbox for arbitrary code. External stdio servers, default file handlers and remote services operate outside the workspace policy. Only connect executables you trust. Review exact arguments, prompts and results.
- Local network HTTP exposes pairing and bearer material to observers. Prefer loopback and an authenticated encrypted tunnel. Rate limiting is shared across clients. Closing a bridge revokes further requests but may leave already dispatched work running.
- Screen capture depends on OS permissions. Linux behavior varies with display server. Keep secrets out of captures, prompts, file paths, command output and remote tool descriptions.

Before release, test each platform, review dependency advisories, protect signing credentials and validate installers and update signatures in clean virtual machines.
