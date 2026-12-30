# ADR 0002: WebContentsView instead of BrowserView

- Status: accepted
- Date: 2026-03-19 (documented 2026-07-17)

## Context

The two WhatsApp sessions were originally embedded with `BrowserView`,
which Electron deprecated in favor of `WebContentsView` (Electron >= 30).
Staying on a deprecated API risked breakage on every Electron upgrade.

## Decision

Migrate `view-manager.js` to `WebContentsView` attached to the main
window's `contentView`. Bounds are derived from `contentView.getBounds()`
with a fallback to `BrowserWindow.getContentSize()` for zero-sized views
(see `getWebContentsViewBounds`, covered by `tests/view-manager.test.js`).

## Consequences

- Aligned with Electron's supported embedding API; upgrades to Electron 41+
  required no changes in this area.
- Layout quirks (for example the Ubuntu/Wayland white border fixed in
  v1.5.2) are handled in one place, `updateViewBounds`.
