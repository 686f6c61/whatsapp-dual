# Changelog

All notable changes to WhatsApp Dual will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.8.0] - 2026-12-29

### Security

- **Dependencies refreshed**: Electron 45.8.2, electron-updater 6.8.11, electron-builder 26.18.0, vitest/@vitest/coverage-v8 5.1.2, @playwright/test 1.66.1 and @electron/asar 3.4.1 (now declared, previously imported undeclared by the packaged E2E tool). Overrides updated to vite 8.4.6, tar 8.2.3, ws 8.23.4, semver 7.8.6 and minimatch 11.0.31. `npm audit` reports 0 vulnerabilities in runtime and development dependencies
- **Signed release chain**: releases now publish `SHA256SUMS.txt.asc` (detached GPG signature) and the public key `assets/keys/release-signing.asc`. The release workflow fails closed if the `RELEASE_SIGNING_KEY` secret is missing
- **Independent checksum verification for `.deb` updates**: before installing, the downloaded package is checked against `SHA256SUMS.txt` (SHA-256) and the GPG signature of that file is verified with the bundled key in an isolated, throwaway keyring. A mismatch or invalid signature aborts the update

### Fixed

- **Single manual-lock handler**: `security:lock` and the fire-and-forget `security:lockNow` from `ipc-handlers.js` were unified into one `security:lockNow` handler in `security.js` (settings-only, unlocked state, PIN enabled). The settings preload now invokes it
- **Sender validation de-duplicated**: the per-role document-origin check that was copied in `ipc-handlers.js` and `security.js` now lives once in `sender-validation.js` (`validateSender`, `isExpectedDocument`, `LOCAL_PAGE_PATHS`), including the WhatsApp predicate for views
- **Store sanitization on startup**: a hand-edited `config.json` with an invalid `defaultAccount` or `security.autoLockTimeout` is repaired in place; `defaultAccount` falls back to `personal` and the auto-lock timeout to 5 minutes, so the app never starts without a view or with an unusable timer
- **Lock screen honours the Settings theme**: `lock.html` and `lock-setup.html` now apply the saved System/Light/Dark theme through `data-theme`, update live on `settings:themeChanged`, and the OS preference is only the fallback for "System"
- **PIN paste**: the lock and PIN setup screens accept a pasted PIN (`Ctrl+V` or context menu), filtering non-digits and clamping to 8 digits
- **`.deb` download flow crash**: `downloadUpdate()` no longer throws when the available update carries no `.deb` asset; it falls back to the confirmation/re-fetch flow
- **Partial settings writes**: `settings:save` validates the whole payload before persisting anything, and `openAsHidden` is only set when `openAtLogin` is enabled

### Changed

- **Coverage**: test suite grown from 172 to 273 tests (26 files, line coverage 72.4 %); new coverage for `tray.js`, `updater.js` flows, `lock-controller` timers/unlock, `main.js` helpers, `.deb` signature verification, sender validation and renderer paste/theme, plus real-Electron E2E for PIN paste, lock-screen theme and manual lock (3 scenarios, also run against the packaged app)
- **ADR/README/CONTRIBUTING alignment**: ADR 0004 validated against electron-builder 26.18.0; README documents the signing/verification commands and the lock-screen behaviour

### Documentation

- **ADRs tracked**: `.gitignore` ignores `docs/` except `docs/adr/`, so ADR 0001–0004 are versioned as intended
- **CONTRIBUTING.md**: project structure and test list refreshed (deb-updater, updater-strategy, renderer flows, preload tests, e2e), build scripts documented (`build:appimage`, `build:snap`, `test:watch`), module responsibilities added
- **README PIN storage claim**: clarified that the PIN record is encrypted with the OS keychain only when one is available, falling back to base64-encoded JSON as `SECURITY.md` already stated
- **Git attributes**: `.gitattributes` added so source files are treated as text and no longer produce binary diffs

## [1.7.0] - 2026-10-24

### Security

- **Startup and setup lock bypasses fixed**: Startup now uses the same logical lock transition as manual and automatic locking. PIN setup has a separate window and state, so auto-lock can no longer return while leaving WhatsApp visible
- **Remote views suspended while locked**: WhatsApp views are detached and destroyed on lock, then recreated from their persistent partitions after authentication. This also stops background activity and notification permission checks while locked
- **Per-operation IPC authorization**: Security channels now enforce sender roles, expected document origins and lock/setup state. Lock, PIN setup, settings and WhatsApp views have separate preload capabilities; an existing PIN cannot be replaced without verifying the current one
- **PIN storage and validation**: PIN records are versioned by protection type, support legacy migration and no longer depend on the current safeStorage availability to select their decoder. Creation, changes, attempts and settings use validated, atomic store transitions
- **Persistent file permissions**: `config.json` uses `0600` on every store rewrite and the user-data directory uses `0700`
- **Navigation hardening**: WhatsApp navigation and permissions require HTTPS, redirects are filtered, local windows deny external navigation and synthetic activity cannot reset the inactivity timer
- **Authenticated session integrity**: Session references use HMAC-SHA-256 with a safeStorage-protected key when available, include ordered relative paths and content lengths, are checked before loading views and are saved during controlled shutdown. The unauthenticated fallback is explicitly documented
- **Reliable session deletion**: Remote views are destroyed before deletion and failures are propagated instead of reporting a successful reset with residual data

### Fixed

- **Lockout countdown**: Reaching the maximum attempts now always returns a finite remaining time, avoiding a permanent `NaN` countdown in the renderer
- **PIN entry shortcuts**: Keyboard shortcuts with Ctrl, Alt or Meta no longer insert digits into PIN fields
- **PIN removal**: Replaced the unsupported Electron `prompt()` flow with an accessible, translated password dialog
- **Desktop association**: Configured `desktopName` and `syncDesktopName` for Linux packages

### Changed

- **Runtime and tooling**: Updated to Electron 45, Vitest 5 and happy-dom 21.0.4, refreshed vulnerable transitive dependencies and restored a clean `npm audit` report for runtime and development dependencies
- **Release validation**: CI now runs unit/integration tests, real Electron E2E tests and packaged E2E tests before publishing artifacts

### Added

- **Security regression coverage**: Expanded the suite to 172 tests covering lock transitions, per-role IPC, safeStorage migrations, lockout responses, navigation, session integrity and deletion failures
- **Real Electron E2E**: Added Playwright coverage for PIN creation, restart, startup lock bypass attempts, unlock and locking during PIN setup. The same scenario runs against an instrumented copy of the packaged application without modifying release artifacts

## [1.6.0] - 2026-08-24

### Security

- **Lock screen bypass fixed**: Account switching (tray menu items, `Ctrl+1`/`Ctrl+2` accelerators) and view reload (`Ctrl+R`) could re-attach the WhatsApp views behind the lock screen while the app was locked, exposing conversations without the PIN. All view-switching entry points now refuse to operate while the app is locked
- **Server-side PIN rate limiting**: The progressive delay after failed PIN attempts (5 s / 30 s / 5 min) was only enforced by the lock-screen renderer; a raw IPC client could brute-force without waiting. The delay is now enforced in the main process before PIN verification
- **`.deb` update path hardening**: The downloaded package filename from the release manifest is now validated against a strict allowlist (preventing path traversal outside the temp directory if the manifest were tampered with), written with `0600` permissions (mitigating TOCTOU swaps on shared `/tmp` systems), and checked against the manifest-declared size before installation
- **Update download bounds**: The `.deb` download now has a 2-minute timeout, a 500 MB size cap, and a content-length consistency check, so a hung or oversized response can no longer stall or bloat the main process
- **Store file permissions**: The electron-store `config.json` (PIN hash, failed-attempt counters, session hashes) is now `chmod 0600` at startup, so other local users cannot read or edit security state
- **Dependency audit**: Resolved all 18 vulnerabilities reported by `npm audit` (fast-uri, js-yaml, builder-util-runtime, undici, brace-expansion chains); bumped Electron to `41.10.6`, electron-builder to `26.15.3`, and updated the `brace-expansion` overrides to fixed versions. `npm audit` now reports 0 vulnerabilities (runtime and dev)
- **Release checksums**: The release workflow now publishes `SHA256SUMS.txt` alongside the artifacts (it previously generated it but never uploaded it), giving a second channel to verify downloads independent of the update manifest; the README documents how to use it

### Removed

- **Stray build artifact**: Deleted a leftover untracked `updater.js` copy in the repository root (identical to `src/main/updater.js`, loaded by nothing)

## [1.5.6] - 2026-07-17

### Fixed

- **`.deb` update did nothing from the menu**: When the startup check had already detected a new version, clicking the "Update available" menu item opened a dialog whose "Download" button silently did nothing on `.deb` builds (it was still gated on the AppImage-only path). Both the menu "Update available" action and the download button now route to the assisted download-and-install flow. Also added a desktop notification when the download starts, so the multi-second download no longer looks frozen

## [1.5.5] - 2026-07-17

### Documentation

- **Screenshot**: Added a screenshot of the app running on Ubuntu to the README

## [1.5.4] - 2026-07-17

### Added

- **Assisted updates for .deb installs**: `.deb` (and non-AppImage) builds can now update. The app checks GitHub for a newer release on every build type, and when one is found it offers to download the new `.deb`, verifies its SHA512, and installs it via the system package manager (`pkexec apt-get install`, which prompts for your password), then restarts automatically. Previously these builds showed a dead-end "not available" message
- **Update integrity check**: Downloaded packages are verified against the SHA512 published in the release manifest before installation

### Changed

- **Update strategy detection**: The updater now distinguishes source builds (no updates), AppImage (in-place self-update via electron-updater), and `.deb`/snap (assisted download-and-install); the "unsupported build" message now only appears for development builds run from source

## [1.5.3] - 2026-07-17

### Security

- **PIN hardening**: Raised PBKDF2-SHA512 from 100,000 to 210,000 iterations (OWASP baseline); existing PINs are upgraded transparently on the next successful unlock. PIN hash comparison now uses constant-time `crypto.timingSafeEqual`
- **Dependency audit**: Resolved all 15 vulnerabilities reported by `npm audit` in development tooling (undici, vite/vitest, tar, tmp, brace-expansion chains); raised the `vite` override to `8.0.16` and the `brace-expansion` override to `5.0.7`, both of which had drifted back into vulnerable ranges. Note: `npm audit` results are dynamic — the "clean report" noted in 1.5.2 was accurate at release time but new advisories were published afterwards
- **Documented limitations**: SECURITY.md now covers the lack of cryptographic signatures on Linux artifacts (integrity relies on HTTPS plus SHA512 checksums) and the best-effort nature of secure deletion on SSDs/journaling filesystems

### Fixed

- **Settings contract**: `security:saveSettings` no longer reports success when asked to enable the PIN while none is configured; the renderer is now told the payload was not fully applied
- **PIN setup feedback**: The "Failed to set PIN" message is no longer wiped immediately after being shown when saving a new PIN fails
- **Accessibility**: Added an accessible label to the PIN input on the lock and PIN setup screens

### Changed

- **Decoupling**: `view-manager` now notifies unread-badge changes through a callback injected from `main.js` instead of requiring the tray module; the application menu receives `security` and `updater` as injected dependencies; the security sub-modules share a single `inject()` dependency-injection pattern
- **Module state**: Grouped the dispersed module-level mutable variables of the main process into a single `state`/`deps` container per module (35 loose variables reduced to 3 justified singles)
- **Sender validation**: The duplicated IPC sender checks in `ipc-handlers.js` and `security.js` now share a single implementation (`sender-validation.js`)
- **Conditional logging**: Debug `console.log` calls now go through `shared/logger.js`, silent in packaged builds (re-enable with `WHATSAPP_DUAL_DEBUG=1`); the window title account name comes from the `ACCOUNTS` constants instead of a hardcoded mapping
- **Shared renderer i18n**: The translation helper `t()` used by the settings, lock, and PIN setup pages now lives in a single shared script (`js/i18n-helper.js`) instead of three duplicated copies

### Added

- **Regression tests**: 71 new tests (32 → 103), including the i18n path traversal fix, secure deletion, session integrity verification, IPC sender validation, PBKDF2 migration, and menu dependency injection
- **Renderer UI tests**: DOM test suites (happy-dom) for the lock screen, PIN setup (both setup and change modes), and settings window, exercised against the real page markup; renderer line coverage is now 82%
- **Coverage tooling**: Installed `@vitest/coverage-v8` so the coverage configuration in `vitest.config.js` is actually runnable (`npx vitest run --coverage`); overall line coverage went from an unmeasurable 0% to 50%

## [1.5.2] - 2026-04-29

### Fixed

- **Ubuntu layout**: Fixed the white border that could appear around WhatsApp Web on Ubuntu/Wayland until the window was resized
- **Linux updater noise**: Stopped automatic update checks from source, `.deb`, and snap builds to avoid misleading AppImage warnings at startup

### Security

- **Dependency maintenance**: Updated Electron and Vitest patch releases, refreshed transitive overrides, and restored a clean npm audit report

### Quality

- **Regression coverage**: Added tests for WebContentsView bounds calculation used by the Linux layout fix

## [1.5.1] - 2026-04-09

### Fixed

- **Packaged startup**: Hardened `electron-store` constructor resolution so installed desktop builds start correctly even when Electron wraps the module export differently from development
- **Desktop launcher**: Prevented the installed Linux launcher from failing immediately with `Store is not a constructor`

### Quality

- **Regression coverage**: Added focused tests for the packaged `electron-store` export shapes seen in production bundles
- **Release packaging**: Switched project build scripts to a traversal-based `electron-builder` wrapper to avoid npm collector failures during Linux packaging

## [1.5.0] - 2026-04-08

### Improved

- **PIN flow polish**: Refined PIN setup and update flow so current-PIN verification, long PIN entry, and unlock behaviour feel consistent end-to-end
- **Inactivity handling**: Improved auto-lock responsiveness by resetting the timer from real activity inside WhatsApp views instead of relying on static timers alone
- **Theme controls**: Added an explicit theme selector in Settings and tightened theme persistence when saving preferences
- **Notifications**: Refined permission handling so desktop notifications stay limited to trusted WhatsApp origins while the rest of the permission surface remains locked down

### Security

- **Runtime refresh**: Updated Electron and project dependencies to their latest stable versions and refreshed transitive overrides
- **Sandbox defaults**: Restored Chromium sandboxing as the default runtime path while keeping an explicit compatibility fallback for environments that need it
- **IPC hardening**: Expanded sender validation across settings, lock, and activity channels
- **Session handling**: Tightened recursive session file operations to avoid following symbolic links outside the intended storage tree

### Quality

- **Coverage refresh**: Added targeted tests for permission allowlisting, auto-lock timer lifecycle, and recursive session scanning
- **Dependency maintenance**: Regenerated lockfile and left the npm audit report clean at release time

## [1.4.0] - 2026-03-19

### Security

- **Path traversal fix**: `i18n:getTranslationsForLanguage` now validates the `lang` parameter with a strict regex and verifies the resolved path stays within the locales directory
- **Sandbox on main window**: Added `sandbox: true` to the main BrowserWindow webPreferences
- **Permission handler**: Added `setPermissionRequestHandler` to block camera, microphone, and geolocation requests from WhatsApp Web views
- **Settings validation**: `updateSecuritySettings` now validates types and ranges for all fields (booleans, integers within bounds)
- **Paranoia mode**: Now shows a confirmation dialog before deleting sessions (previously deleted immediately)
- **Listener cleanup**: `preload-settings.js` now calls `removeAllListeners` before registering `once` to prevent listener accumulation

### Fixed

- **Theme persistence**: `settings:save` now persists the theme setting to the store
- **Auto-submit overlap**: Lock screen clears previous auto-submit timer before setting a new one
- **i18n state mutation**: `getTranslationsForLanguage` reads the locale file directly instead of mutating the global i18n state
- **Power monitor settings**: `lockOnSuspend` and `lockOnScreenLock` are now checked at event time, not at registration time, so changes take effect without restart
- **Window bounds**: Added `useContentSize: true` to prevent the menu bar from clipping the bottom of the WhatsApp view

### Changed

- **Architecture**: Split `main.js` (893 lines) into 4 focused modules: `main.js` (286), `window-manager.js` (319), `view-manager.js` (331), `ipc-handlers.js` (198)
- **Architecture**: Split `security.js` (909 lines) into facade + 3 sub-modules: `pin-manager.js` (345), `lock-controller.js` (166), `session-protection.js` (341)
- **Singleton store**: Single `electron-store` instance created in `main.js` and injected into all modules via `initStore()`
- **Menu API**: `createMenu()` now accepts an options object instead of 6 positional parameters
- **Comment fix**: Updated main.js header from "BrowserView" to "WebContentsView"

### Added

- **Unit tests**: 22 tests with Vitest covering PIN management, verification, lockout, settings validation
- **SECURITY.md**: Responsible disclosure policy, security architecture, known limitations
- **Test infrastructure**: `vitest.config.js`, `tests/setup.js` with Electron mocking via Module patching

### Documentation

- **README.md**: Updated project structure to reflect new modular architecture
- **CONTRIBUTING.md**: Updated project structure, key files table, Node.js 22, removed `@version` from header template, added `npm run dev` and `npm test`

## [1.3.0] - 2026-03-02

### Security

- **Electron 39**: Updated from Electron 33 to 39, resolving 13 npm vulnerabilities including ASAR bypass and tar path traversal
- **electron-builder 26**: Updated from 25.1.8 to 26.x
- **electron-updater 6.8**: Updated from 6.3.9 to 6.8.3
- **IPC sender validation**: Added `validateSender` check to `verifyPIN` handler (was missing unlike other mutating handlers)
- **IPC type validation**: All mutating IPC handlers now verify argument types (`typeof pin === 'string'`, `typeof settings === 'object'`)
- **Settings input validation**: `settings:save` now validates language against available languages list, defaultAccount against whitelist, and booleans against type
- **Lock window sandbox**: Both lock screen and PIN setup windows now run with `sandbox: true`
- **CSP frame-src**: Added `frame-src 'none'` to Content Security Policy on settings.html, lock.html, and lock-setup.html
- **Listener leak fix**: Changed `ipcRenderer.on('security:pinSetupDone')` to `ipcRenderer.once()` in preload-settings to prevent listener accumulation
- **SHA256 checksums**: Release workflow now generates and publishes SHA256SUMS.txt for all artifacts

### Changed

- **BrowserView -> WebContentsView**: Migrated from deprecated `BrowserView` API to `WebContentsView` with `contentView.addChildView()`/`removeChildView()` pattern
- **Node.js 22**: CI workflow updated from Node 20 to Node 22
- **Copyright**: Updated copyright year range to 2024-2026
- **postinst.sh**: Connected existing post-install script to electron-builder deb configuration

### Improved

- **Module-level helpers**: Extracted `quitApp()` and `reloadActiveView()` from `createWindow()` closure to module scope, eliminating duplicate definitions in `settings:save`
- **powerMonitor guard**: Added `powerMonitorInitialized` flag to prevent duplicate `suspend`/`lock-screen` listener registration

### Removed

- **Dead renderer files**: Removed `index.html`, `renderer.js`, `theme.js`, `renderer/js/i18n.js`, and `main.css` (never loaded by mainWindow)
- **Dead IPC handlers**: Removed `switch-account`, `get-current-account`, `open-settings`, `open-about`, `settings-changed`, `quit-app` (only called from dead renderer.js)
- **Dead constant**: Removed `SHORTCUTS` from constants.js (unused since v1.2.1 removed global shortcuts)
- **Dead preload listener**: Removed `settings.onChanged` from preload-settings.js (`settings-updated` channel was never sent)
- **Version tags**: Removed per-file `@version` JSDoc tags (version tracked in package.json only)

## [1.2.1] - 2026-01-26

### Security

- **Settings contextIsolation**: Settings window now uses `contextIsolation: true` with a secure preload script instead of `nodeIntegration: true`
- **Lock screen bypass prevention**: Settings window cannot be opened while the lock screen is active
- **PIN removal verification**: Removing PIN now always requires entering the current PIN first
- **IPC sender validation**: Security-sensitive IPC handlers validate that requests come from known application windows
- **BrowserView sandboxing**: WhatsApp views now run with `sandbox: true` for additional process isolation
- **URL scheme allowlist**: External link handler only allows `https:` and `http:` schemes, blocking `file://`, `javascript:`, etc.
- **CSP hardening**: Removed `'unsafe-inline'` from `style-src` in all HTML files; inline styles replaced with CSS classes

### Fixed

- **Tray account switching**: Account switching from the system tray now works correctly (was using incorrect IPC event name)
- **Quit from tray/menu**: Quit now properly sets the quitting flag, preventing minimize-to-tray from blocking the quit operation
- **Menu Reload**: Reload now reloads the active WhatsApp BrowserView instead of the main window frame
- **Lock screen initialization**: Lock screen now checks for lockout status on load, showing the lockout timer if applicable
- **PIN setup race condition**: Settings window now uses a completion callback instead of `setTimeout` to detect PIN setup completion

### Changed

- **No global shortcuts**: Removed system-wide `globalShortcut` registrations that could conflict with other applications; menu accelerators provide the same functionality
- **BrowserView factory**: Deduplicated BrowserView creation code into a shared `createAccountView()` function
- **Dynamic User-Agent**: Chrome version in User-Agent string now matches the actual Electron Chrome version
- **Deprecated API cleanup**: Replaced deprecated `getBrowserView()`/`setBrowserView()` with `getBrowserViews()`/`addBrowserView()`
- **Object.hasOwn**: Replaced `hasOwnProperty()` calls with the modern `Object.hasOwn()` static method

### Improved

- **Lock screen i18n**: Lock screen and PIN setup screen now support translations via the preload i18n API
- **DOM null safety**: Added null checks for DOM elements in the main renderer to prevent runtime errors
- **Error handling**: Added `.catch()` to all `shell.openExternal()` calls; improved error logging in file permission operations
- **PIN auto-submit debounce**: Added debounce flag to prevent double-submission during PIN auto-submit
- **Dead code removal**: Removed unused functions (`setMainWindow`, `hasUnreadMessages`, `getUpdateInfo`, `removePINNoVerify`)
- **Deduplicated show listener**: Consolidated two `mainWindow.on('show')` listeners into one

## [1.2.0] - 2026-01-26

### Added

- **File Downloads**: Files from WhatsApp Web now download properly
  - Native "Save As" dialog appears when downloading images, documents, audio, and video
  - Works independently for both Personal and Business accounts

## [1.1.9] - 2026-01-08

### Fixed

- **Window Sizing**: Fix initial BrowserView bounds on Linux

## [1.1.8] - 2026-01-08

### Fixed

- **Single Instance**: Fixed window restore when app is hidden in tray

## [1.1.7] - 2026-01-08

### Fixed

- **Single Instance**: Clicking the app icon now focuses the existing window instead of opening duplicates

## [1.1.6] - 2026-01-07

### Fixed

- **External URLs**: Links now open in the default system browser instead of inside the app

## [1.1.5] - 2026-01-06

### Added

- **Tray Notification Indicator**: Visual indicator in the system tray when you have unread messages
  - Tray icon changes to message icon when any account has unread messages
  - Automatically detects unread messages from page title
  - Returns to normal icon when all messages are read
  - Works with both Personal and Business accounts

## [1.1.0] - 2026-01-05

### Added

- **PIN Protection**: Secure your WhatsApp sessions with a 4-8 digit PIN
  - PBKDF2-SHA512 hashing with 100,000 iterations
  - Secure storage using OS keychain (libsecret on Linux)
  - PIN required on app startup when enabled
- **Auto-Lock**: Automatically lock the application after inactivity
  - Configurable timeout from 1-30 minutes (default: 5 minutes)
  - Lock on system suspend
  - Lock on screen lock
- **Quick Lock**: Lock application instantly with Ctrl+L or from Settings menu
- **Brute Force Protection**: Progressive delays after failed PIN attempts
  - No delay for first 3 attempts
  - 5 second delay after 4-5 attempts
  - 30 second delay after 6-7 attempts
  - 5 minute delay after 8-9 attempts
  - 30 minute lockout after 10+ attempts
- **Paranoia Mode**: Optional automatic session deletion after max failed attempts
  - Uses secure 3-pass random data overwrite
  - Ensures complete data destruction
- **Lock Screen UI**: Modern numpad interface for PIN entry
  - Visual feedback for PIN input
  - Lockout countdown timer
  - Forgot PIN with full reset option
- **Security Settings Panel**: Complete configuration in Settings window
  - PIN setup, change, and removal
  - Auto-lock configuration
  - Advanced security options

### Changed

- Settings window height increased to accommodate security panel
- Menu now includes "Lock now" option when PIN is enabled

### Security

- PIN never stored in plain text
- Session data protected from unauthorized access
- No backdoor or recovery mechanism by design

## [1.0.3] - 2025-01-05

### Added

- **Auto-update system**: The application now checks for updates automatically and notifies users when a new version is available
- **Update indicator**: Red dot appears in the Help menu and tray when an update is available
- **Keyboard shortcuts dialog**: View all shortcuts from Help menu
- **Professional documentation**: Comprehensive JSDoc documentation across all source files

### Changed

- Updated Electron from version 28 to 33 for improved performance and security
- Updated electron-builder to version 25.1.8
- Updated electron-updater to version 6.3.9
- Updated electron-store to version 8.2.0
- Improved code organization with section separators and comments

### Fixed

- Fixed sandbox error on Linux with Electron 33+ by adding `--no-sandbox` flag

## [1.0.2] - 2025-01-04

### Added

- **Internationalization (i18n)**: Full support for multiple languages
- **Spanish translation**: Complete Spanish language support
- **Language selector**: Change language from Settings without restart
- **Real-time language preview**: See translation changes immediately in Settings

### Changed

- Menu now uses localized strings
- Tray menu now uses localized strings
- Settings window fully localized

## [1.0.1] - 2025-01-03

### Added

- **System tray integration**: Minimize to tray and quick access menu
- **Minimize to tray option**: Keep app running in background when closed
- **Start minimized option**: Launch directly to system tray
- **Quick account switching from tray**: Switch accounts without opening window

### Fixed

- Window state persistence improvements
- Memory usage optimizations

## [1.0.0] - 2025-01-02

### Added

- **Initial release** of WhatsApp Dual
- **Dual account support**: Run WhatsApp Personal and Business simultaneously
- **Session isolation**: Complete separation using Electron BrowserView partitions
- **Account switching**: Quick switch with Ctrl+1 and Ctrl+2
- **Settings window**: Configure default account and startup behavior
- **Dark/Light theme**: Automatic theme detection following system preference
- **Native notifications**: Separate notifications for each account
- **Auto-start**: Option to launch with system
- **Linux packages**: .deb, .AppImage, and .snap formats

### Technical

- Built with Electron 28
- Uses BrowserView with `persist:` partitions for session isolation
- electron-store for settings persistence
- electron-builder for packaging

---

## Version History Summary

| Version | Date | Highlights |
|---------|------|------------|
| 1.5.2 | 2026-04-29 | Ubuntu layout fix, Linux updater guard, dependency maintenance |
| 1.5.1 | 2026-04-09 | Packaged startup fix for installed desktop builds |
| 1.5.0 | 2026-04-08 | Runtime refresh, sandbox defaults, PIN flow polish, dependency maintenance |
| 1.4.0 | 2026-03-19 | Modular architecture, 22 unit tests, security fixes, SECURITY.md |
| 1.3.0 | 2026-03-02 | Electron 39, WebContentsView, security audit fixes, dead code removal |
| 1.2.1 | 2026-01-26 | Security hardening, bug fixes, code quality |
| 1.2.0 | 2026-01-26 | File downloads |
| 1.1.5 | 2026-01-06 | Tray notification indicator for unread messages |
| 1.1.0 | 2026-01-05 | PIN protection, auto-lock, security features |
| 1.0.3 | 2025-01-05 | Auto-updates, Electron 33, documentation |
| 1.0.2 | 2025-01-04 | Internationalization, Spanish support |
| 1.0.1 | 2025-01-03 | System tray integration |
| 1.0.0 | 2025-01-02 | Initial release |

## Upgrade Notes

### From 1.1.0 to 1.1.5

No manual intervention required. The tray notification indicator works automatically.

### From 1.0.3 to 1.1.0

No manual intervention required. Security features are optional and disabled by default. To enable PIN protection, go to Settings > Security and set up a PIN.

### From 1.0.2 to 1.0.3

No manual intervention required. The application will prompt you to restart to install updates when available.

### From 1.0.1 to 1.0.2

No manual intervention required. Your settings will be preserved.

### From 1.0.0 to 1.0.1

No manual intervention required. Your login sessions will be preserved.
