# 0030. Let the SDK keep the keys of the home link

- **Date:** 2026-12-23
- **Status:** Accepted
- **Decided by:** the spec Chris approved
- **Spec:** [home link](../superpowers/specs/2026-12-23-home-link-design.md), sections 4 and 12. Changes [design](../hestia-v1-design.md), section 9.1, which left this to apps

## Context

When the design was written, encrypting and keeping keys was every app's own work. Since [0026](0026-the-sdk-guards-the-key.md) the SDK does it.

## Decision

`hestia.link.add(code)` keeps the link's key as an encrypted record under the app's vault, in a collection of its own, `hestia.links`. The app never handles the key, and does not see that record in `records.changes`. Locking the vault ends all connections.

## Why

- All of the person's devices have the link after one scan.
- An app cannot log or lose a key it never holds.
- A link that works while the app is locked would be a way around the lock.

## Consequences

- The right `link` needs `records` as well.
- A lost device has seen the link's key. It no longer gets through Hestia once it is signed out, but whoever controls the server could make use of the key. So apps should suggest a new link after `removeOtherDevices`.
