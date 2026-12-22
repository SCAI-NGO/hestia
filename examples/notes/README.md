# Notes: an example app for Hestia

One note, encrypted in the browser and kept on a Hestia server. It shows what an app has to do itself, because Hestia and `hestia-client` don't: hold a key, encrypt, and decide what happens when two versions meet.

> **Synthetic data only.** The byte layout below is a **proposal awaiting review**. Don't put anything real in here, and don't build on the format yet.

## Try it

With a server running on `http://localhost:8080` (see the [main README](../../README.md#development)):

```sh
pnpm --filter notes-example dev      # http://localhost:5173
pnpm --filter notes-example build    # static files in dist/, for any folder of any web server
pnpm --filter notes-example test
```

Elsewhere than on `localhost` the app needs `https://`: browsers offer encryption only there.

## How it behaves

- **It loads the note when it opens** and asks before replacing text you haven't saved.
- **If the server has another version,** it shows both and lets you pick. Nothing is overwritten before that. If only the answer to your own save was lost, it notices and says "Saved".
- **If the server has an older note than this browser has seen, or none any more,** it says so and does not apply it. You can save on top of it.
- **If the note doesn't open,** it says so and replaces it only when you press the button for it.
- **Another browser gets a key of its own,** and so another record ID: it does not see this note at all. Bringing a key to a second device is not part of this example.

## What it keeps, and where

| What | Where |
|---|---|
| The vault: its ID and its key, the key as a `CryptoKey` that cannot be exported | IndexedDB, `notes-example` |
| The server's address, and the highest revision seen | IndexedDB, `notes-example` |
| The tokens for the server | IndexedDB, `hestia-client` (kept by the SDK) |
| Text not saved yet, unencrypted, only while you are away connecting | sessionStorage |

**Clear the browser's data and the note is lost.** There is no copy of the key. Browsers may also clear it themselves when space runs out or a site goes unused for long; a real app needs a way to back up its key.

**A stolen browser profile means a readable note.** "Cannot be exported" stops scripts from reading the key's bytes, not from using the key, and the browser still writes it to the disk. Whoever has the profile has the key and the tokens. The same goes for a script that gets into the page: it cannot carry the key away, but it can read the note while it runs. Hence the strict Content Security Policy in `index.html`. It cannot forbid other sites to frame the page, which a meta tag is unable to do: send `frame-ancestors 'none'` as a header when you host it.

## The format

Appendix A of the [design](../../docs/hestia-v1-design.md), with this byte layout, `hestia-ref-v1`. Text is UTF-8, `‖` joins bytes.

| Part | Definition |
|---|---|
| Vault | 16 random bytes ID, 32 random bytes key |
| Derived keys | HKDF-SHA-256, 32 bytes, salt = vault ID, info = `hestia-ref-v1/ids` or `hestia-ref-v1/collection/` + collection name |
| Collection ID | First 16 bytes of HMAC-SHA-256(ids key, `0x01` ‖ name) |
| Record ID | First 16 bytes of HMAC-SHA-256(ids key, `0x02` ‖ collection ID ‖ key) |
| Bound data | `hestia-ref-v1` ‖ vault ID ‖ collection ID ‖ record ID ‖ `rev` as 8 bytes, big-endian |
| Body | 12 random bytes nonce ‖ AES-256-GCM(collection key, padded JSON), its 16-byte tag at the end |
| Padding | Length of the JSON as 4 bytes, little-endian ‖ JSON ‖ zeros, up to 1 KiB, 2 KiB, 4 KiB … 1 MiB, then in steps of 256 KiB |

The JSON may have 1 MiB; larger values are meant to become blobs, which Hestia does not have yet. [`test-vectors.json`](test-vectors.json) has inputs and outputs for all of it.

**What the server still sees:** that there is a record, its revision, its rough size and when it is written.

The note is the record `note` in the collection `notes`, its value `{ "text": "…" }`.

## The code

`src/vault.ts` and `src/padding.ts` are the format, `src/note.ts` compares what the server says with what this browser has seen, `src/keeper.ts` is the IndexedDB, `src/start.ts` runs once per page load, and `src/App.tsx` is the page. The padding and some tests come from Chatsundere's `packages/crypto`, as their headers say.
