# Playground: try Hestia, and read how an app uses it

One page with everything the SDK offers, and for each part one short file that shows how it is done. The [notes example](../notes/README.md) is the smallest useful app; this one shows the rest.

> **Made-up data only.** No independent audit of Hestia has taken place.

## Try it

The [main README](../../README.md#try-it-on-your-own-computer) starts it together with a server, with nothing but Docker: <http://localhost:5174>. To work on it, with a server on `http://localhost:8080`:

```sh
pnpm --filter playground-example dev      # http://localhost:5174
pnpm --filter playground-example build    # static files in dist/, for any folder of any web server
pnpm --filter playground-example test
```

Elsewhere than on `localhost` it needs `https://`: browsers offer encryption, passkeys and the camera only there.

1. **Connect,** and create the vault with a passphrase of at least 12 characters.
2. **Write a note.** Under "Activity" you see what the server got: ciphertext.
3. **Open device 2 in a new tab.** Connect there as well, choose "Another device has it", and bring the code over from "Manage the vault", "Add a device" in the first tab.
4. **Change the same note on both** without saving in between, then save both: the second is asked.
5. **Send a file,** break it off, and go on.
6. **Call an address on the internet** that refuses browsers, under "Home and internet", and see that Hestia can read this one. With the [program at home](../../docs/home-link.md), link it with a code, ask Ollama, and call again: now it cannot.
7. **Lock the vault,** or reload the page: the passphrase is needed again, and what you had begun to write is still there.
8. **Remove all other devices** in the first tab, and see device 2 lose its access.

## Where to read

`src/sdk/` is plain TypeScript without React. The page shows each file under "How this works".

| File | Shows |
|---|---|
| [`connect.ts`](src/sdk/connect.ts) | Introducing the app, going to Hestia and coming back |
| [`vault.ts`](src/sdk/vault.ts) | The key: create, unlock, recover, add another device |
| [`notes.ts`](src/sdk/notes.ts) | Writing and deleting records, conflicts, many at once |
| [`sync.ts`](src/sdk/sync.ts) | Keeping a device up to date: the signal, the cursor, a restored server, comparing without content |
| [`drafts.ts`](src/sdk/drafts.ts) | Keeping something on the device, sealed with the vault's key |
| [`files.ts`](src/sdk/files.ts) | Files: going on after a break, fetching a part, cleaning up |
| [`elsewhere.ts`](src/sdk/elsewhere.ts) | Services at home, and calls to addresses that refuse browsers |
| [`errors.ts`](src/sdk/errors.ts) | What each error means for the person |

`src/panels/` is the page. Three files are there only because this is a playground: `activity.ts` watches the requests, `device.ts` and `storage.ts` let one browser play several devices.

## What it does not show

- **Working offline.** Everything read lives in memory and is fetched anew after a reload. An app that keeps data on the device seals it as `drafts.ts` does, and keeps the cursor beside it.
- **Noticing an old server.** It takes what a restored server has. The [notes example](../notes/README.md) remembers the highest revision it has seen and asks.
- **Merging.** It asks which version to keep. What an app can do better depends on its data.
- **Devices apart from each other.** Several tabs of one browser are separate to Hestia, not to someone with access to that browser.
