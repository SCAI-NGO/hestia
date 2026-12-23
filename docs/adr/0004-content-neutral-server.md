# 0004. Keep the server neutral; the encryption format belongs to the app

- **Date:** 2026-12-22
- **Status:** Accepted; in part superseded by [0026](0026-the-sdk-guards-the-key.md)
- **Decided by:** Chris, with Lyra (Gate 1)
- **Spec:** [design](../hestia-v1-design.md), section 4.2 and appendix A

## Context

The first plan put encryption, merging and adding devices into Hestia's client. Apps should also work with other backends, or with none.

## Decision

- The server treats bodies, blobs and deletion markers as opaque bytes. It checks size, checksum and revision, never meaning.
- Appendix A describes a reference format. Apps are advised to use it; Hestia neither checks nor requires it.
- The format binds a vault ID chosen by the app, not the server, organisation or domain.

## Why

- Data can move between backends without encrypting it again.
- A server that cannot interpret content needs no change when an app changes.
- AES-256-GCM through WebCrypto is built into browsers and already tested in Chatsundere.

## Consequences

- We must never claim that "Hestia encrypts your data". The app does.
- A careless app can store plaintext, and Hestia cannot tell.
- The example app shows the format; it is not part of the SDK.
