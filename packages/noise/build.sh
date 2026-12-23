#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0

# Builds the module that ships (src/module.js) and the one for the published test vectors (vectors/, not kept). Needs
# the Rust of rust/rust-toolchain.toml and wasm-bindgen 0.2.130. CI runs it and compares the bytes.
set -euo pipefail
cd "$(dirname "$0")/rust"

test "$(wasm-bindgen --version)" = "wasm-bindgen 0.2.130"
# Nothing of the computer that builds may end up in the module.
export RUSTFLAGS="--remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=/cargo --remap-path-prefix=$PWD=/src"
target=wasm32-unknown-unknown

cargo build --locked --release --target $target
wasm-bindgen target/$target/release/hestia_noise.wasm --target web --omit-default-module-path --out-dir pkg
bun ../wrap.ts pkg ../src

cargo build --locked --release --target $target --features vectors --target-dir target/vectors
wasm-bindgen target/vectors/$target/release/hestia_noise.wasm --target web --out-dir ../vectors
