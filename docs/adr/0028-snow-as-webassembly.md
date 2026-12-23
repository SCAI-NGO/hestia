# 0028. Encrypt the home link with snow, compiled to WebAssembly

- **Date:** 2026-12-23
- **Status:** Accepted
- **Decided by:** Chris
- **Spec:** [home link](../superpowers/specs/2026-12-23-home-link-design.md), section 2. Carries out [0012](0012-home-link-always-encrypted.md)

## Context

The home link needs the same Noise handshake in browsers and in the program at home. No JavaScript library for Noise has been reviewed. A browser cannot open TLS inside a tunnel.

## Decision

`packages/noise` wraps [snow](https://github.com/mcginty/snow), a Noise library in Rust, as WebAssembly, for both ends. Only the encryption is Rust. The built module lies in the repository, and CI builds it again and compares the bytes.

`Noise_NNpsk0_25519_ChaChaPoly_SHA256`, with a random key of 256 bits per app.

## Why

- snow is maintained, widely used, and was reviewed in 2024.
- With the module in the repository nobody but us needs Rust, and nobody has to believe that the module comes from the source beside it.
- The random key goes into the handshake. Whoever records everything and has a quantum computer one day can undo the elliptic curve, but not guess the key.

## Consequences

- **The review covers neither today's version of snow nor its use as WebAssembly.** Chris decided knowing this. The audit of the home link looks at it.
- An app with a strict Content Security Policy needs `'wasm-unsafe-eval'`, as it does for Argon2 already.
- Noise allows only messages of up to 65,535 bytes, so everything is cut into frames.
