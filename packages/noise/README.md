# hestia-noise

The encryption of Hestia's home link: [snow](https://github.com/mcginty/snow) 0.10.3, compiled to WebAssembly for browsers and Bun. It speaks one handshake, `Noise_NNpsk0_25519_ChaChaPoly_SHA256`, and does nothing else: no protocol, no framing, no storage of keys. Apache-2.0.

**What has been reviewed:** Trail of Bits looked at snow in 2024, as a native library and in an older version. Neither this version nor WebAssembly was part of that. The thin layer in `rust/src/lib.rs` is ours. The published test vectors pass.

`src/module.ts` and `src/bindings.*` are built from `rust/` and kept in the repository, so nobody needs Rust to use Hestia. CI builds them again and fails if a single byte differs.

```sh
# After a change in rust/ only. Needs rustup and:
cargo install wasm-bindgen-cli --version 0.2.130 --locked
./build.sh && bun test
```

A page with a Content Security Policy must allow `'wasm-unsafe-eval'` in `script-src`. That permits WebAssembly, not JavaScript's `eval`. In a worker, the worker's own policy counts; `hestia-noise/load` is the same in one piece, for bundlers that cannot split a worker.
