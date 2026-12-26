# Release checklist

## Local build

1. Follow README and start with a clean checkout. Verify the package version in package.json, Cargo.toml, both lockfiles and tauri.conf.json. Use the same version in the MCP server response.
2. Run npm ci and the verification commands. Run `npm run tauri build` for an unsigned native build. Do not distribute test builds as signed releases.
3. Check the bundle directory for Windows MSI and NSIS, macOS DMG, or Linux AppImage and DEB. The default Tauri target set can also produce RPM and app bundles.

## Signing

- Generate a dedicated updater key with `npm run tauri signer generate -- -w <private-path-outside-repository>`. Keep an offline backup. Save the private key and password in the protected release environment as TAURI_SIGNING_PRIVATE_KEY and TAURI_SIGNING_PRIVATE_KEY_PASSWORD.
- Set UPDATER_PUBLIC_KEY and UPDATER_ENDPOINT as GitHub environment variables. Use the public key file contents and an HTTPS endpoint serving the published latest.json. The checked-in Tauri config contains a public verification key and GitHub endpoint. Settings offers a manual update check and asks before installing. Verify the overlay matches that key for the target audience.
- Windows needs WINDOWS_CERTIFICATE as a base64 PFX and WINDOWS_CERTIFICATE_PASSWORD. The workflow imports it into the temporary runner certificate store. For local builds set WINDOWS_THUMBPRINT to the installed signing certificate. Configure hardware-backed signing separately if required by the issuer.
- macOS needs APPLE_CERTIFICATE as a base64 Developer ID Application identity, APPLE_CERTIFICATE_PASSWORD, APPLE_SIGNING_IDENTITY, APPLE_ID, APPLE_PASSWORD as an app-specific password, and APPLE_TEAM_ID. Verify notarization and stapling.
- For a signed local build supply the corresponding process environment through your secret manager and run the commands below. The generated Tauri overlay contains public settings only. Do not create an environment file.

```sh
node scripts/release.mjs
npm run tauri build -- --config src-tauri/signing.json
```

## Publish

For an independent fork without an existing remote, install GitHub CLI and run from the repository directory.

```sh
gh auth login
gh auth status
gh repo create GeminiX-Desktop --public --source=. --remote=origin --push
```

Protect release tags and the release environment. Review third-party Actions and pin reviewed revisions before production. Run the draft workflow manually on the reviewed revision. Verify the version and tag before publishing. Inspect signatures with Get-AuthenticodeSignature on Windows and codesign, spctl and stapler on macOS. Check every updater artifact, signature, platform URL and version in latest.json. Install, upgrade, uninstall, revoke a workspace, deny a write, pair a real device and rotate its token in clean test accounts before publishing.

See Tauri's [updater guide](https://v2.tauri.app/plugin/updater/), [Windows distribution](https://v2.tauri.app/distribute/windows-installer/) and [Apple signing](https://v2.tauri.app/distribute/sign/macos/).
