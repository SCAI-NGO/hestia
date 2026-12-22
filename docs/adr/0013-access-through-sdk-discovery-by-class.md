# 0013. Access only through the SDK, services found by class

- **Date:** 2026-12-22
- **Status:** Accepted
- **Decided by:** Chris, with Lyra (Gate 1)
- **Spec:** [design](../hestia-v1-design.md), sections 6 and 9.1

## Context

Users should not copy addresses, and an app should not care whether a model runs at a provider or in the next room.

## Decision

- `hestia-client` is the only supported way in. The wire protocol is documented so that clients in other languages can follow.
- An app asks for what is available and gets services with a name, an ID and a class such as `llm::ollama`. A class names the API spoken, not the product.
- For a linked service the SDK hands out a replacement for `fetch` and `WebSocket`, so existing client libraries work unchanged.
- The classes are listed in `packages/protocol/service-classes.json`; new ones come by pull request, private ones are `x::<name>`.

## Why

- An app that knows one class works with every service that speaks it.
- No address on screen means none to mistype or leak.

## Consequences

- The replacement `fetch` must satisfy real libraries: see [the spike](../spikes/2026-12-22-fetch-bridge.md).
- A service that answers but speaks its API badly is the app's to handle.
