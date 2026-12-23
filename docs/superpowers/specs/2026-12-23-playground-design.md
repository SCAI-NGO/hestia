# Playground: the reference client

**Date:** 23 December 2026. **Asked for by Chris** the same day: a client with a user interface to try out Hestia's functions, whose TypeScript shows how to use the SDK. The command line tool is a piece of its own.

## Goals

- Every function of the SDK can be tried by hand, on a phone or a computer, against any Hestia.
- An app developer finds, for each function, one short file that shows its use, without React in it.
- Several devices can be tried in one browser.

**Not goals:** an app for real use, offline work, merging texts, measuring performance (the command line tool does that). Chatsuki becomes the real reference application.

## Approaches

| | For | Against |
|---|---|---|
| Extend `examples/notes` | One example only | It is the smallest possible start and is being rewritten with the SDK; it would lose what makes it readable |
| Replace it | One example only | The browser tests rest on it |
| **A second example, `examples/playground`** | Notes stays the ten-minute example, the playground shows everything; both can be built at the same time | Two apps to keep current |

## What a person sees

One page, in the look of Kumbukumbu (ADR 0016), from 380 px up. Its panels, top to bottom:

1. **Connection:** address, connect, disconnect.
2. **Vault:** create it, unlock and lock it, the recovery key, add a device, see and remove devices. Everything below needs an open vault.
3. **Records:** a list of small notes; write, change, delete. A conflict shows both versions and asks. "Write 100" fills a page at once.
4. **Sync:** the cursor, the last signal and what it brought. Two devices side by side show a change arriving.
5. **Files:** upload with progress, breaking off and going on, download, a part only, delete.
6. **Activity:** every request to Hestia: method, path, status, time, size, and the body as it was sent. So one sees that only ciphertext leaves the browser. It stays on the page and is gone with it; tokens and the sign-in are never in it.

Each panel has "How this works", which shows the source file behind it, taken from the build itself, so it cannot go out of date.

**A second device** opens in a new tab: the same page with a store of its own. The tab keeps its device in `sessionStorage`, so it survives the way to Hestia and back. All devices of one browser share its origin, so to Hestia they are the same app with several accesses.

## Code

`src/sdk/` has one file per area (`connect.ts`, `vault.ts`, `records.ts`, `sync.ts`, `files.ts`), without React: this is what people read. `src/panels/` has the matching interface. `src/activity.ts` is the `fetch` handed to the SDK. Licence Apache-2.0; nothing is copied from Kumbukumbu but token names and values, as in `examples/notes`.

Port 5174, because Hestia knows an app by its origin. In Docker it belongs to the profile `example`.

## Errors and tests

Every `HestiaError` is shown in words at the panel that caused it. An ended access leads back to "Connect", what is typed stays.

- Vitest for `src/sdk/` and `src/activity.ts`, written first.
- Playwright: connect, create a vault, write, a second device receives it, a conflict, a file, lock and unlock.
- Checked by hand with screenshots at 380 and 1280 px, light and dark.

## What came out differently

- The SDK encrypts by itself and brings the vault, so `vault.ts` is short: most of it is one call each.
- A draft of a note is kept on the device, sealed, to show `vault.seal` and `vault.open`.
- When another device has changed the key, the SDK leaves the vault open for what lies on the device. The page locks it and asks for the new key, since it keeps nothing else there.
- `records.get` and `idOf` are not used: the page always has the contents. The command line tool tries them.
