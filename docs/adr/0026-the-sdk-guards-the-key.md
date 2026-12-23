# 0026. Let the SDK encrypt and guard the key

- **Date:** 2026-12-23
- **Status:** Accepted
- **Decided by:** Chris
- **Spec:** changes [design](../hestia-v1-design.md), sections 6 and 7 and appendix A

Supersedes the parts of [0004](0004-content-neutral-server.md) and [0007](0007-thin-client-separate-sync-core.md) that leave encryption and adding devices to apps. The rest of both stands: the server is neutral, and merging belongs to apps.

## Context

Storing ciphertext is safe only if the key is. We had left both to each app, with an example to copy. An app that stores the key in the browser as it is, or derives it from the login, looks just as good to the person as one that does it well.

## Decision

- `hestia-client` encrypts every record and file, and offers no way to send anything else. The work is done by `hestia-vault`, a package that knows nothing of Hestia and works with any backend.
- The key on a device is always locked: by a passphrase, and by a passkey with PRF if the person wants. The passphrase is asked for at least every seven days.
- The key is random. It reaches another device by a code that works once, or by a recovery key.
- One action signs out all other devices and changes the key.
- How and why is documented for people who write their own client, with a checklist and test vectors. We take no responsibility for clients that deviate.

## Why

- What can be left out will be left out. The safe way is now the only one, and the shortest.
- One implementation can be audited; one per app cannot.
- A separate package keeps the freedom to leave Hestia, which was the reason for 0007.
- **Weighed: encryption as an option.** An app would have to know what it is doing to leave it out, and its users would never hear of it.
- **Weighed: a lock only if the app wants it.** Without one, a copy of the disk is a copy of the data.

## Consequences

- The library is no longer thin: Argon2 adds a WebAssembly module, and an app's Content Security Policy needs `'wasm-unsafe-eval'`.
- After every page load people have to unlock. That is the price.
- The server still cannot tell what it stores. "Hestia encrypts your data" stays wrong; "hestia-client does" is right.
- A mistake in the format now hits every app at once. It has to be audited before real data.
- Apps can no longer see records of other formats.
