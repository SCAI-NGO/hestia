# Notes: an example app for Hestia

One note, encrypted in the browser and kept on a Hestia server, on as many devices as you like. It shows what an app has to do besides calling [`hestia-client`](../../packages/client/README.md): let people unlock their key, bring it to another device, and decide what happens when two versions meet.

> **Synthetic data only.** The encryption has not been reviewed yet. Don't put anything real in here.

## Try it

The [main README](../../README.md#try-it-on-your-own-computer) starts it together with a server, with nothing but Docker. To work on it, with a server on `http://localhost:8080`:

```sh
pnpm --filter notes-example dev      # http://localhost:5173
pnpm --filter notes-example build    # static files in dist/, for any folder of any web server
pnpm --filter notes-example test
```

Elsewhere than on `localhost` the app needs `https://`: browsers offer encryption only there.

## How it behaves

- **On the first device you choose a passphrase.** It opens the key in this browser after every page load. A passkey can do that too; the passphrase is then asked for once a week.
- **Another device joins with a code** from one that has the key already, or with the recovery key. Look under "Your devices and keys".
- **If a device gets lost,** "Sign out all other devices" ends their access and changes the key. To connect again, Hestia asks for your password. You then get a new recovery key; the others can join again.
- **It loads the note once it is unlocked** and asks before replacing text you haven't saved.
- **If the server has another version,** it shows both and lets you pick. Nothing is overwritten before that. If only the answer to your own save was lost, it notices and says "Saved".
- **If the server has an older note than this browser has seen, or none any more,** it says so and does not apply it. You can save on top of it. What this browser has seen counts for every server, so connecting to a different one looks the same.
- **Your text stays on the page** whenever the server is not known to have it, and the browser asks before you close the page.
- **If the note doesn't open,** it says so and replaces it only when you press the button for it.

## What it keeps, and where

| What | Where |
|---|---|
| The key, locked by the passphrase and, if you want, a passkey; the tokens for the server | IndexedDB, `hestia-client` (kept by the SDK) |
| The server's address and the highest revision seen | IndexedDB, `notes-example` |
| The text on the page, **encrypted**, from the moment you connect until the note is saved or loaded, and the address you are connecting to | sessionStorage, gone with the tab |

**Without a device and without the recovery key the note is lost.** Nobody can reset the passphrase. Browsers may clear what they keep when space runs out or a site goes unused for long, so make a recovery key.

**A script that gets into the page while it is unlocked can read the note.** It cannot carry the key away. Hence the strict Content Security Policy in `index.html`. It cannot forbid other sites to frame the page, which a meta tag is unable to do: send `frame-ancestors 'none'` as a header when you host it, as the [`Caddyfile`](Caddyfile) here does. `'wasm-unsafe-eval'` is there for Argon2, which turns the passphrase into a key.

**What the server still sees:** that there is a record, its revision, its rough size, and when and from which address it is written. More in [Client security](../../docs/client-security.md).

## The code

`src/note.ts` compares what the server says with what this browser has seen, `src/Keys.tsx` is everything about the passphrase, passkey, codes and recovery key, `src/keeper.ts` is the IndexedDB, `src/start.ts` runs once per page load, and `src/App.tsx` is the page. The format of what is encrypted is in [`hestia-vault`](../../packages/vault/README.md). The note is the record `note` in the collection `notes`, its value `{ "text": "…" }`.
