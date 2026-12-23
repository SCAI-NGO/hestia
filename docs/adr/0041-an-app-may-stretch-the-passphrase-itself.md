# 0041. Let an app do the passphrase's Argon2id elsewhere

- **Date:** 2026-12-23
- **Status:** Accepted; its last consequence is changed by [0056](0056-the-home-link-may-encrypt-in-a-worker.md)
- **Decided by:** Claude, for the maintainer to confirm
- **Spec:** adds to [0026](0026-the-sdk-guards-the-key.md)

## Context

`hestia-vault` runs Argon2id as WebAssembly on the page. A strict Content Security Policy forbids that, and an app may want it strict: `'wasm-unsafe-eval'` for the whole page is one more thing an injected script can use.

## Decision

- `hestia-client` and `hestia-vault` take an option `stretch`. It gets the normalised passphrase as bytes, the salt, memory and passes, and returns the 32 bytes of Argon2id.
- Everything else stays in the library: normalising, the shortest length, the costs, what is wrapped with the result. A result of another length is refused.

## Why

- **Weighed: a worker in the library.** Its address, its policy and Trusted Types depend on how an app is built and served; a library cannot know them.
- **Weighed: Argon2id in plain JavaScript.** Many times slower, so people would get lower costs or long waits.
- The format does not change. A device locked with one opens with the other.

## Consequences

- An app can hand in something weaker, and the library cannot tell. It could have shown the passphrase to anybody before, too: the app is trusted with it either way ([threat model](../threat-model.md)).
- Files and the home link still need WebAssembly on the page.
