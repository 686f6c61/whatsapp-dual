# ADR 0003: one persistent Chromium partition per account

- Status: accepted
- Date: 2026-01 (documented 2026-07-17)

## Context

The product's core promise is running WhatsApp Personal and WhatsApp
Business side by side without either session leaking into the other
(cookies, storage, service workers, notifications).

## Decision

Each account gets its own persistent Chromium session partition:
`persist:whatsapp-personal` and `persist:whatsapp-business`, declared in
`shared/constants.js` (`ACCOUNTS`) and applied in
`view-manager.js#createAccountView`. Accounts are configuration, not code:
the same creation path builds both views from `ACCOUNTS`.

Session directories under `userData/Partitions` are additionally protected
by `security/session-protection.js`: owner-only file permissions
(0600/0700), SHA-256 integrity hashes checked on startup, and best-effort
secure deletion on reset.

## Consequences

- Complete state isolation between accounts, verified by Chromium itself.
- The partition names are part of the on-disk contract; renaming them
  would log every user out.
- Supporting a third account would require extending `ACCOUNTS` plus the
  fixed personal/business references in menu, tray, and view creation —
  a known, accepted rigidity for this product's scope.
