# 0003. Give each record a revision of its own beside the server's sequence

- **Date:** 2026-12-22
- **Status:** Accepted
- **Decided by:** Chris, with Lyra (Gate 1)
- **Spec:** [design](../hestia-v1-design.md), sections 4.1, 5.1 and 5.2

## Context

In Chatsundere one number, assigned by the server after encryption, served as both revision and cursor. The client could not bind it into the ciphertext, so an old version could be replayed unnoticed (analysis, W3).

## Decision

- `rev` belongs to a record, is chosen by the client and always increases: one more than the highest it has ever seen for that record. A write names its `base`; the server accepts it only if `base` is current and `rev` is higher.
- `seq` belongs to a space and domain, is assigned by the server and drives the change feed. The cursor advances only from the feed, never from a write response.

## Why

- The client knows `rev` before it encrypts, so it can bind it and detect a rollback.
- Gaps in `rev` keep a recovery after a restore from looking like a rollback.
- Rejected: one number for both jobs.

## Consequences

- The server sees how often each record changes.
- A device that never saw newer data cannot detect a rollback; the documentation says so.
- After a restore two devices may use the same `rev` for different content. The epoch tells them to compare everything.
