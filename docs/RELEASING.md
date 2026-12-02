# Releasing

> **macOS is not supported for now.** Releases are built and tested on Windows and Linux only. The macOS notes below are kept for when it comes back.

## Making a release

1. Set the new version in `package.json` and `src-tauri/Cargo.toml`. `src-tauri/tauri.conf.json` reads it from `package.json`, so leave its `"version": "../package.json"` alone. Run `npm install --package-lock-only` and `cargo check --manifest-path src-tauri/Cargo.toml` so the lock files follow, then `npm run version:check`, which fails if any of them disagree. Both numbers matter: the installers take the version from `package.json`, and the app reports Cargo's, which the update check compares with the latest release.
2. Add the release's notes to the top of `CHANGELOG.md`.
3. Run every check: `npm run typecheck`, `npm test`, `npm run i18n -- --check`, `npm run licenses:check`, `npm run test:rust`, then `npm run app:debug` and `npm run e2e`.
4. Build the installers with `npm run tauri build` on Windows and on Linux, and write `SHA256SUMS.txt` for them.
5. On GitHub, create a release with a new tag such as `v1.2.3` on that commit, paste the notes from `CHANGELOG.md`, attach the installers and `SHA256SUMS.txt`, and press **Publish**. The notes are what the app shows under "Check for updates", as Markdown.

Publishing is what makes a release visible to the update check. The check asks GitHub for the latest published release, which leaves out drafts and pre-releases, and compares its tag with the running version. Tags are read as `v1.2.3` or `1.2.3`.

### Installers

| Platform | Files | Target set in |
|---|---|---|
| Windows x64 | NSIS `.exe` installer | `tauri.conf.json` |
| macOS | `.dmg`, compressed `.app` | `tauri.macos.conf.json` |
| Linux x64 | `.deb`, `.AppImage` | `tauri.linux.conf.json` |

`bundle.targets` is a single list in Tauri's config, so each platform has a small override file beside `tauri.conf.json`, which Tauri merges on top of it. The AppImage and the `.deb` need at least the glibc of the machine that built them, so build them on the oldest distribution you want to support. Built on Ubuntu 22.04, they run on Ubuntu 22.04, Debian 12 and other distributions from 2022 on.

## Repository settings

These are set on GitHub, not in the code:

- **Private vulnerability reporting**: Settings > Code security > "Private vulnerability reporting" > Enable. `SECURITY.md` sends people there, and the link in it does nothing until this is on. GitHub offers it for public repositories, so turn it on when the repository goes public. Until then nobody outside can see the repository to report anything.

## Code signing

Nothing is code signed yet, so operating systems warn about the downloads. Each release's notes tell people what to expect.

| Platform | What people see | What to do |
|---|---|---|
| Windows | SmartScreen: "Windows protected your PC" | "More info", then "Run anyway" |
| macOS | "Apple could not verify" the app. It is ad-hoc signed (`signingIdentity: "-"`), which Apple Silicon needs in order to run at all, but that does not satisfy Gatekeeper | Try to open it, then System Settings > Privacy & Security > "Open Anyway" |
| Linux | Nothing for the `.deb`. An AppImage has to be marked executable | `chmod +x LoreCraft*.AppImage` |

What signing would need:

- **Windows:** a code signing certificate from a certificate authority, or an Azure Trusted Signing account. Set `bundle.windows.signCommand`, or the certificate settings in `bundle.windows`, in `tauri.windows.conf.json`, and give the build the certificate's secrets. Reputation with SmartScreen builds up over time unless the certificate is an EV one.
- **macOS:** an Apple Developer account (paid) and a "Developer ID Application" certificate. Set `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD` and either `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID` or `APPLE_API_ISSUER`, `APPLE_API_KEY`, `APPLE_API_KEY_PATH` as environment variables for the build, and remove `signingIdentity` from `tauri.macos.conf.json`. Tauri then signs and notarizes during the build. See <https://v2.tauri.app/distribute/sign/macos/>.

## Updates

The app does not install anything by itself. Help > "Check for updates" and the setting "Check for updates at startup" (off by default) call `src-tauri/src/updates.rs`, which makes one plain GET to `https://api.github.com/repos/CodeCat04/LoreCraft/releases/latest` with the User-Agent `LoreCraft`. A person reads the notes and downloads the new version from the release page.

GitHub answers 404 while no release has been published, and also while the repository is private. The app reports that calmly when someone asked, and says nothing at startup.

### Adding Tauri's signed auto-updater later

This needs a signing key the project does not have yet. It is separate from the code signing above, and it signs update bundles only.

1. Generate a key with `npx tauri signer generate -w ~/.tauri/lorebook.key`, and keep the private key and its password safe. Losing it means existing installs can never update again.
2. Add `tauri-plugin-updater`, and `plugins.updater.pubkey` and `plugins.updater.endpoints` in `tauri.conf.json`. The endpoint for GitHub releases is `https://github.com/CodeCat04/LoreCraft/releases/latest/download/latest.json`. Set `bundle.createUpdaterArtifacts` to `true`.
3. Set `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` as environment variables for the build. It then signs the bundles and writes `latest.json`, which goes on the release with the installers. Its download addresses must point at that release's tag.
4. Keep `updates.rs`, or replace it with the plugin's check. Either way, ask before installing anything, and keep the startup check off by default.

## Logs

Logs are in the `logs` folder of the app's data folder, and Help > "Open log folder" shows them. `lorebook.log` is the newest. It moves to `lorebook.1.log` at 1 MB, and four old files are kept. No log leaves the computer unless someone sends it.

Logs are meant to be safe to attach to a public bug report, so they hold event names, codes and scrubbed error wording, never prose, lore, prompts, model responses, keys or file contents. See the top of `src-tauri/src/logs.rs` before adding a log call.

Help > "Copy diagnostics" gives the version, build type, OS, web view version and whether PDF export works, with no paths or content.

## State of each platform

Windows is the only platform that is used day to day. This much was checked by hand on the others, on Ubuntu 24.04 under WSL with no system packages installed:

- Linux: the Rust tests, typecheck, Vitest and `npm run build` pass. A `.deb` is made, with its dependencies, a desktop entry that opens `.lorecraft` files, and their file type. The app starts under WebKitGTK, creates a project, shows the wiki and the export screen, copies diagnostics, and checks GitHub for updates. The AppImage was not made there, so the release workflow's first run, or a dry run of it, is its first real test.
- macOS: the Rust code type-checks for `aarch64-apple-darwin`. Nothing has been built, linked or run on a Mac yet.

Known gaps:

- **PDF export** is Windows-only, since it uses WebView2's `Page.printToPDF`. The export screen says so and offers the other formats. Adding it means `print_*` methods on `Host` in `src-tauri/src/lib.rs`, using `WKWebView.createPDF` on macOS and WebKitGTK printing on Linux, and returning true from `supports_pdf`.
- **Quitting on macOS:** Cmd+Q in Tauri's default menu probably ends the app without asking about unsaved changes. This is not checked yet. No work would be lost, because the session is offered for recovery at the next start. Closing the window does ask.
- **Linux keys:** API keys need a Secret Service provider, such as GNOME Keyring or KWallet. Without one, Settings > AI reports a credential store error, and local models still work.
- **MP4 video without H.264:** most `.mp4` and `.mov` files use H.264, which WebView2 plays through Windows' own media features. Windows N editions leave those out until the Media Feature Pack is added, and Windows Server leaves them out too. There a video figure says the computer cannot play MP4 videos and how to add the pack. On Linux, WebKitGTK plays H.264 only with GStreamer's plugins for it, such as `gstreamer1.0-libav`, and without them the figure gives the general "cannot be played" message.
- **Linux file association:** the `.deb` tells the desktop about `.lorecraft` files (`src-tauri/linux/lorecraft-mime.xml`). An AppImage cannot, so with one, open projects from inside the app.
