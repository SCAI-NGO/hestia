# Changelog

What changed for the people who use, run and build on Hestia, per release.

## 0.1.0 (unreleased)

Nothing released yet. The first version is the walking skeleton: one server, one user, one app, one encrypted record there and back.

### New

- **Claim a new server:** it prints a setup token at its start, and whoever has it creates the one account. Through the API only for now, without pages.
- **Sign in without showing the server your password** (OPAQUE), for 30 days. Unknown usernames get answers like known ones, and ten attempts a minute are the limit.
- **`HESTIA_PUBLIC_URL` is now required;** the server refuses to start without it. The README lists all settings.
