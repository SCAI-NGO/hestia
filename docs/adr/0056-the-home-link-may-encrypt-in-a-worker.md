# 0056. Let the home link encrypt in a worker of the app

- **Date:** 2026-12-24
- **Status:** Accepted
- **Decided by:** the maintainer: an app's page can do without WebAssembly, and the app starts the worker. How the work is divided is a call made while building.
- **Spec:** adds to [0028](0028-snow-as-webassembly.md) and [0041](0041-an-app-may-stretch-the-passphrase-itself.md)

## Context

snow is WebAssembly, so a page with a home link needed `'wasm-unsafe-eval'`. An app that has the passphrase stretched in a worker, to keep its page strict, could not use a home link.

## Decision

The option `linkWorker` gives the SDK a worker that the app has started. The worker calls `serveNoise()` from `hestia-client/noise-worker`. **Only the encryption moves:** handshake, sealing and opening. The WebSocket, the tokens and the streams stay on the page.

- Each connection has a `MessagePort` of its own. The worker answers in the order it is asked.
- Any fault in the worker ends the connection, as does ten seconds without an answer.
- When the line of a connection breaks, what has come before is still opened and read, then it ends.
- The worker loads the encryption before the line is opened: the home waits ten seconds for the whole greeting.
- What waits for a busy worker is limited, or a relay could fill the page's memory. An honest home stays far below.
- Without the option everything stays as it was, on the page.

## Why

- **The worker needs no network,** so its policy can forbid it. The one place where WebAssembly may run reaches no server but the app's own, for scripts.
- **Weighed: the socket and the streams in the worker too.** Fewer messages to and fro, but the worker would need the network and the tokens, and every body, brake and abort would have to be passed on by a protocol of our own.
- **Weighed: the SDK starts the worker.** Its address, its policy and Trusted Types belong to the app, as in 0041.
- **Order is not trusted, it is checked.** Noise counts the messages in both directions: a mix-up makes the other side refuse and ends the connection, it never passes unnoticed.

## Consequences

- The link's key and everything said go through the app's worker. That is the app's own code, trusted as the page is.
- The keys of a connection exist in the worker only. The link's key lies in the vault, on the page, as before.
- Each message is handed over twice, without being copied. How much slower that is on a phone has not been measured.
- Files still need WebAssembly on the page.
