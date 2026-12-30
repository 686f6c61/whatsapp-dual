# ADR 0001: modular main process with facade and dependency injection

- Status: accepted
- Date: 2026-04-08 (documented 2026-07-17)

## Context

Up to v1.3.0 the whole main process lived in a single `main.js` of ~900 lines
(windows, views, tray, menu, updater, security, IPC). Changes in one area
routinely broke others and nothing could be tested in isolation.

## Decision

Split the main process into focused modules wired together by a thin
`main.js` orchestration layer (~300 lines):

- `window-manager.js`, `view-manager.js`: window/view lifecycle.
- `security.js`: facade over three sub-modules (`security/pin-manager.js`,
  `security/lock-controller.js`, `security/session-protection.js`). The
  facade owns wiring; sub-modules receive their dependencies through a
  single `inject({...})` function each — never by requiring peers.
- `menu.js`, `tray.js`, `updater.js`, `help.js`, `ipc-handlers.js`: services
  that receive their collaborators (callbacks, `security`, `updater`) as
  options from `main.js` instead of requiring them directly.
- Cross-module callbacks (for example the unread badge:
  `viewManager.setOnUnreadChanged(tray.setNotificationState)`) are injected
  from `main.js`, keeping sibling modules decoupled.

Module-level mutable state inside each module is an accepted consequence of
this pattern (plain CommonJS modules, no classes); it stays private to each
module and is reset only through the injected entry points.

## Consequences

- Modules are unit-testable with fake dependencies (see `tests/`).
- `main.js` is the single place where the object graph is assembled.
- Adding a service means threading it through `main.js`, which is mildly
  verbose but keeps every dependency explicit.
