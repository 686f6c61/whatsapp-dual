# ADR 0004: traversal wrapper around electron-builder

- Status: accepted
- Date: 2026-04-09 (documented 2026-07-17)

## Context

electron-builder 26.8.1 resolves the production dependency tree by parsing
`npm list` output, which fails on npm 10/Linux in this project and aborts
Linux packaging. electron-builder ships an alternative "traversal" node
module collector that walks `node_modules` directly, but offers no public
switch to select it.

## Decision

Build through `scripts/electron-builder-traversal.js`, an 18-line wrapper
that patches `Packager.prototype.getPackageManager` to force
`PM.TRAVERSAL` and then delegates to the standard electron-builder CLI.
All `build:*` npm scripts go through the wrapper.

## Consequences

- Linux packaging (AppImage/deb/snap) works reliably on npm 10.
- The wrapper imports electron-builder internals
  (`app-builder-lib/out/packager`, `app-builder-lib/out/node-module-collector`),
  which are not public API. It is validated against the exact pinned
  version `electron-builder@26.18.0` (upgraded from 26.8.1 in the 2026-12-29
  dependency refresh); any upgrade of electron-builder must re-test the
  wrapper and expect to adapt or delete it if upstream fixes the npm collector.
