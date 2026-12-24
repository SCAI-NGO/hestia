# 0045. Let people delete what an app has stored, and start it anew

- **Date:** 2026-12-24
- **Status:** Accepted
- **Decided by:** the maintainer that it is built; how, Claude, for the maintainer to confirm
- **Spec:** [operations and comfort](../superpowers/specs/2026-12-24-operations-design.md)

## Context

Whoever lost every device and the recovery key could never use that app again on their server: the vault's envelope was still there (`vault_exists`), and nothing removed it. Nor could anybody free the room of an app they no longer use.

## Decision

- Hestia's page lists each domain with what it has stored, and deletes all of it after the password was typed again: records, deletion markers, files and wrapped keys.
- Every access to that domain ends first, and all other browsers are signed out of Hestia.
- **The sequence goes on, and that domain gets an epoch of its own.** Devices see it as they see a restore.

## Why

- **By domain,** since that is what apps share. The page names the apps.
- **A new epoch,** or a device with an old cursor would take the empty feed for "nothing new". For the domain only: other apps have lost nothing.
- **Weighed: start the sequence at 1 again.** The same numbers would then mean two different things.

## Consequences

- A device that still has the data may store it again once it is let in. The page says so. An app should ask first.
- Backups still have it.
