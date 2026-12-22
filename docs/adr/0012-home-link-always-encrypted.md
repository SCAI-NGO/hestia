# 0012. Home link: always end-to-end encrypted, one link key per app

- **Date:** 2026-12-22
- **Status:** Accepted
- **Decided by:** Chris, with Lyra (Gate 1)
- **Spec:** [design](../hestia-v1-design.md), section 9.1

## Context

People want their own Ollama or MCP server from anywhere, without opening ports. A relay that could read this traffic would break Hestia's promise.

## Decision

- One path, always encrypted between app and sidecar. There is no switch to change that.
- The sidecar issues a random 256-bit link key per app, shown as a QR code or text. It never passes through Hestia. Deleting it removes the app at once.
- Every connection combines the link key with fresh X25519 keys in an established Noise handshake with a pre-shared key, through a reviewed implementation.
- Only listed services are reachable; within a service nothing is filtered, and the interface says so.

## Why

- Hestia learns who connects, when and how much, but not to what.
- A link key that leaks later does not open recordings; and as long as it stays private, a quantum computer does not either.
- Filtering inside a service would mean understanding every API.

## Consequences

- Programs without the SDK cannot use the home link.
- Which Noise implementation is an open choice: see [the spike](../spikes/2026-12-22-noise-psk.md).
- A linked app can do everything the linked services offer.
