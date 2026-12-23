# 0044. Limit what a person stores, and keep a reserve on the disk

- **Date:** 2026-12-24
- **Status:** Accepted
- **Decided by:** the maintainer that it is built; how, Claude, for the maintainer to confirm
- **Spec:** [operations and comfort](../superpowers/specs/2026-12-24-operations-design.md)

## Context

Nothing limited how much a person or an app stored. On a full disk writing, deleting and signing in all failed, so nobody could make room.

## Decision

- **Per person,** all apps together: a default for the server, replaced by what an admin sets. Charged as section 10 of the design says: encrypted bytes, 512 for each record and 4 KiB for each file.
- Triggers in the organisation's database count, in the same transaction as the write. Uploads reserve their size when they begin.
- **A write that makes the space larger** is refused with 507, `space_full`. One that does not always goes through, also far above the limit.
- **While less than a reserve is free on the disk,** by default 256 MiB, nothing new is stored: 507, `disk_full`.
- **Wrapped keys are never refused.** They are small and limited in number.
- No limit by default. The SDK gives `full` for both, and `usage()`.

## Why

- **Triggers,** so that no path that writes can forget to count.
- **The reserve** is what lets SQLite write its log while somebody deletes or signs in.
- **Weighed: refuse keys too.** Then somebody without room could not add a device or lock out a lost one.
- **Weighed: a limit by default.** Most servers are for one person, who would meet a limit nobody has set on purpose.

## Consequences

- Of section 10, limits per organisation, for the number of records and for proxy traffic are not built. There is one organisation today.
- Without a limit one person can still use up the disk for all others. What stays possible is reading, deleting and signing in.
- The answer carries no numbers, unlike in the design; `usage()` has them.
