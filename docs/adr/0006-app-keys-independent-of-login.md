# 0006. Keep app keys independent of the login

- **Date:** 2026-12-22
- **Status:** Accepted
- **Decided by:** Chris, with Lyra (Gate 1)
- **Spec:** [design](../hestia-v1-design.md), section 7

## Context

Chatsundere stored the master key on the server, wrapped by a key from the OPAQUE login (W9). OPAQUE is not post-quantum safe, and a guessed password would then open everything.

## Decision

- Nothing is derived from the login password or from OPAQUE. Signing in gives access to ciphertext only.
- Hestia stores small, labelled, opaque key envelopes per app domain, optionally with an expiry. It never creates, derives or sees a key.
- Each app domain has a key of its own.

## Why

- Recorded logins that a future quantum computer breaks still reveal no content.
- One compromised app cannot open another app's data.

## Consequences

- Signing in on a new device is not enough to read anything: the app must bring the key there.
- Losing every device and every recovery means losing the data. Apps must say so.
