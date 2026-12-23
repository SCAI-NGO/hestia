# 0007. Keep the client SDK thin; the sync core is separate

- **Date:** 2026-12-22
- **Status:** Accepted; in part superseded by [0026](0026-the-sdk-guards-the-key.md)
- **Decided by:** Chris, with Lyra (Gate 1)
- **Spec:** [design](../hestia-v1-design.md), section 6

## Context

Offline work, encryption, merging and device setup are the hard part of a local-first app. Built into Hestia's client, they would tie every app to Hestia.

## Decision

- `hestia-client` covers sign-in, discovery, records, blobs, the change feed, the proxy and the home link. It has no merge rules and no knowledge of record types.
- Offline queue, storage encryption, conflicts and device setup live in a separate sync core that works with any backend. It is not part of this repository.

## Why

- An app keeps the freedom to leave Hestia.
- The SDK stays small enough to audit and to port to other languages.

## Consequences

- Hestia alone gives an app no offline mode.
- Merge tests belong to the sync core; Hestia tests the protocol.
