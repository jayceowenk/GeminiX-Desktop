# GeminiX Desktop privacy

On first launch you choose local permissions. Settings can revoke them. Explicit local actions and an enabled bridge work independently of the model.

In live mode the app sends your prompt, selected image, recent conversation, workspace names, enabled project memories, connected tool schemas and approved results to Google using your API key. Review [Gemini API terms](https://ai.google.dev/gemini-api/terms) before submitting confidential information. External MCP servers receive approved arguments and may retain them under their own policies. An enabled mobile bridge returns selected results to its authenticated client.

The app stores conversation text, settings, playbooks, run history, roots, approval timelines, diffs, pre-edit snapshots, project notes, MCP profiles and audit events in the application data directory under com.geminix.desktop. SQLite is unencrypted. GeminiX holds image attachments in memory. On Linux the desktop screenshot portal may save a PNG to disk. Manage that file through your desktop environment. Model responses may repeat image or tool content. The app records target paths, commands, decisions, time and duration. Keep sensitive details out of targets and exported logs. There is no built-in analytics service.

The API key and bridge token digest use Windows Credential Manager, macOS Keychain or Linux Secret Service. The SDK needs the key in memory. If you choose the encrypted fallback for your API key, SQLite stores a salted passphrase-encrypted copy using PBKDF2 and AES-GCM. New chats preserve previous threads. Removing workspace access leaves historical records and snapshots in app data. To clear local data, remove the key, stop the bridge, quit, and remove the application data directory and any remaining credential entries. Backups and exported files require separate cleanup.

## Optional account and Private Relay

BYOK works without an account. The account service stores your normalized sign-in email, password hash, device sessions, hashed relay keys, wallet history and Stripe billing references. Stripe handles payment details. The desktop keeps its account credentials and active relay key in the OS credential store. The relay forwards prompts and attachments to the configured Gemini upstream and records usage totals without storing prompt bodies. Desktop conversation storage remains local. Consult the applicable upstream terms for provider retention and training policies.
