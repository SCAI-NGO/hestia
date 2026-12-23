# hestia-client

How a web app uses a Hestia server from the browser. Apache-2.0, no framework needed. It signs in, keeps the access alive, **encrypts everything before it leaves the device**, stores records and files, and tells what has changed on other devices.

> **The encryption has not been reviewed yet.** Made-up data only, until it has.

It is not on npm yet. Inside this repository, add `"hestia-client": "workspace:*"`. For any other, `pnpm --filter hestia-client pack-file` makes one file, `dist/hestia-client-….tgz`, with JavaScript and types: `pnpm add ./hestia-client-….tgz`.

## Example

```ts
import { createHestia } from 'hestia-client';

const hestia = createHestia({
  server: 'https://hestia.example', // typed by the person
  app: { name: 'Notes', domain: 'example.notes' },
  scopes: ['records'], // and 'blobs' for files
  collections: ['notes'], // every one the app uses
});

// Once, on every page load. It picks up the answer if the person is just coming back from Hestia. If it throws
// `unreachable`, the answer usually stays in the address, so that a reload within a minute can still use it.
await hestia.completeSignIn(); // 'signed-in' | 'declined' | 'nothing-to-do'
if (!(await hestia.signedIn())) connectButton.onclick = () => hestia.signIn(); // leaves the page

// Then the key. After every page load it is locked.
switch (await hestia.vault.state()) {
  case 'none': // the first device; on any other, `join` or `restore`
    await hestia.vault.create(passphrase);
    break;
  case 'locked':
    await hestia.vault.unlock({ passphrase });
}

const { results } = await hestia.records.write([
  { collection: 'notes', key: 'shopping', base: 0, value: { text: 'Milk' } },
]);
if (results[0]?.status === 'conflict') {
  // Another device was faster and nothing was written. `current` is its record; what to do is up to you.
}
const { records } = await hestia.records.get([{ collection: 'notes', key: 'shopping' }]);
```

`createHestia` itself throws a `HestiaError` if the address cannot be one: it must be `https://`, or `http://` for `localhost` and `127.0.0.1`.

## The key

`hestia.vault` holds the key to the app's data. There is no way past it: without an unlocked vault, `records` and `blobs` throw `locked` or `no_vault`. The key is random. The server never gets it, and signing in to Hestia does not bring it. **Whoever loses every device and the recovery key has lost the data,** so tell people to make one.

| Moment | Call |
|---|---|
| The person's first device | `create(passphrase)`; throws `vault_exists` if there is data already |
| After a page load, or after `lock()` | `unlock({ passphrase })` or `unlock({ passkey: true })` |
| A device that has been left alone | `lock()`. When, is up to the app. |
| Offering a passkey | `passkeysWork()`, then `addPasskey(proof, userName)`. It throws `passkey_failed` if the passkey cannot protect a key; the passphrase stays in any case. |
| Another device | here `createDeviceCode(proof)`, best shown as a QR code; there, once signed in, `join(code, passphrase)`. The code works once, for ten minutes. |
| A way back when every device is lost | `createRecoveryKey(proof)`, to be written down. If it throws `unreachable`, the one before may have ended all the same: tell the person, and make another. Later `restore(recoveryKey, passphrase)` |
| A lost device | `removeOtherDevices(proof)` signs out all others and changes the key. It also signs the person out of Hestia's own page in every browser, so that a lost device cannot let itself in again. The recovery key ends with it, so make a new one right away. |
| Leaving a borrowed device | `signOut()` and `forget()` |

`proof` is `{ passphrase }` or `{ passkey: true }`: whatever changes who can get at the data asks again. The passphrase is each device's own and has at least `shortestPassphrase` characters. With a passkey it is still asked for every seven days (`passphrase_needed`), so that nobody forgets it.

A code holds the server's address as well: `readDeviceCode(text)` gives it, or null if the text is no code. A new device can so be told where to sign in.

`vault.seal(name, value)` and `vault.open(name, bytes)` encrypt what the app keeps on the device itself, a cache or a draft. **Don't put readable data into IndexedDB or the like;** browsers write it to the disk.

What lies behind this, and what to look out for in a client of your own: [Client security](../../docs/client-security.md).

## Records

A record is any JSON value of at most 1 MiB (`largestValue`), in one of your `collections`, under a `key` you choose. The server sees neither name.

- **`base`** is the `rev` you build on, 0 for a new record. The answer holds the new `rev`. It grows with every write, but not by one.
- **To delete,** write `{ collection, key, base, deleted: true }`. The deletion travels to the other devices like any change.
- **A record you read** has a `state`: `ok` with its `value`, `deleted`, or `unreadable`. The last means that it was changed by someone without the key, or comes from a newer version of your app. Don't take it for a deletion.
- **Repeating a write is safe.** If the first attempt did arrive, the second one says `ok`.
- **Keep the highest `rev` you have seen** of each record, encrypted with `seal` or not. A server that sends a lower one has been restored from a backup, or holds something back; nobody but the app can notice. Pass it as `seen` when you write on top of such a record.

## Several devices

A whole app that works offline and syncs, in a hundred lines, is `Notebook` in [`devices.test.ts`](tests/devices.test.ts). It is tried with three devices, lost answers and restarts.

`changes` says what other devices have written, a page at a time:

```ts
let { epoch, cursor } = await loadSyncState(); // yours to keep; cursor 0 at the start
for (let more = true; more; ) {
  const page = await hestia.records.changes({ since: cursor });
  if (page.epoch !== epoch) {
    // The server was restored or set up anew: its numbers start again, so begin at 0 and compare everything.
    ({ epoch } = page);
    cursor = 0;
    continue;
  }
  await take(page.records); // deletions are among them
  ({ next: cursor, more } = page);
  await saveSyncState({ epoch, cursor }); // only now: a page that was not dealt with comes again
}
```

When to ask? `onChange` calls you about a second after any device has written, and whenever something may have been missed:

```ts
const stop = hestia.onChange(() => syncSoon()); // one run at a time; a call during a run means: once more
```

It says *that* something changed, not what, also for this device's own writes. It reconnects by itself and ends for good when the access ends, so call it again after `signIn()`. Each tab holds a line of its own, 16 per person and app at most. On `http://localhost` a browser allows six connections per server in all, so many open tabs block each other there; https does not have this limit.

- A record appears once, in its latest state. One that is rewritten while you page moves to the end, so nothing is missed.
- `changes({ since, bodies: false })` gives up to 1,000 records per page without their content, and so without their `key`; `idOf(collection, key)` says which `id` belongs to a record you know. Fetch those the device lacks with `get`, or read them with their content later. Good for a first sync that shows a list early, and for skipping your own writes.
- If your cursor is above 0 and below `oldest`, deletions may be missing: start at 0 and drop what no longer appears. It is 0 for now, as the server keeps every deletion marker.
- For the first upload of a device, `write(items, { mode: 'each' })` writes everything that is not in conflict and reports the rest. The default, `all`, is for changes that belong together.
- **`key_changed`** means that this device was removed, or away while the key was changed. It has to `join` again, or `restore`.

### Writing little

A phone's battery and a small server's disk both count writes, not bytes. Three rules:

- **Collect.** Write a few seconds after the last keystroke, and everything that has changed in one `write`. Five records in one batch cost less than five batches of one: about 42 kB on the disk each instead of 63 kB, measured with records of 1 kB.
- **Keep a record to what changes together.** A text and its ten old versions in one record write everything again with each letter. Old versions belong in records of their own.
- **Give things a random key,** not their path or title. Then renaming changes one record, not all below it.

## Files

```ts
const { id } = await hestia.blobs.upload('photo.jpg', file, { onProgress: (bytes) => show(bytes) });
// Keep `id` in a record, together with the name and the type: the server knows neither.
const blob = await hestia.blobs.download(id); // null if the server does not have it
const part = await hestia.blobs.download(id, { start: 0, end: 1_000_000 });
```

- **A broken upload goes on** if you call it again with the same name and content within a day.
- **The size is visible** to the server, to the byte. Records are padded; files are not.
- **`list()`** gives every file with the day it was stored, so that an app can find those no record points to and `delete` them. Leave out recent ones: another device may still be writing the record.
- A download is a `Blob`. The browser may put a large one on the disk, unencrypted, until the page is gone.

## Limits

These are exported, so that an app can split its work before it writes:

| | At most |
|---|---|
| `limits.batchItems` | 100 records in one `write` or `get` |
| `largestValue` | 1 MiB in one value, as JSON |
| `limits.batchBytes` | 4 MiB in all records of one `write`, encrypted; each is padded, up to 1 MiB to a power of two |
| `pageRecords`, `pageHeads` | 200 records with, 1,000 without content in one page of `changes` |
| `requestBytes` | 6 MiB in the whole request as JSON |
| `answerBytes` | 16 MiB in all bodies of one answer, before base64url |

The package checks the number of records and the size of the request before it sends anything; the server checks the rest. Either way you get `too_large`.

## Errors

Everything the package throws on purpose is a `HestiaError`; `message` can be shown.

| `code` | What it means | What to do |
|---|---|---|
| `signed_out` | There is no access, or it has ended | Offer to connect again |
| `unreachable` | No answer in time, or the server is failing. The access is kept. | Try again later |
| `too_large` | A value, the request or the answer is too large, or there are more than 100 records; nothing was written | Send fewer records at a time, or a smaller one |
| `no_vault`, `locked` | There is no key here, or it is locked | Create, join or restore; unlock |
| `wrong_passphrase`, `weak_passphrase` | It is not the one of this device, or too short for a new one | Ask again |
| `passphrase_needed` | The passkey alone is not enough: a week has passed | Ask for the passphrase |
| `passkey_failed` | The person declined, or this passkey cannot protect a key | Offer the passphrase |
| `vault_exists` | The app has data already, from another device | `join` or `restore` |
| `bad_code` | A code or recovery key that is mistyped, used up, too old or no longer valid | Ask for a new one |
| `key_changed`, `other_vault` | This device was removed; or its key belongs to other data than the server has | `join` or `restore` |
| `unreadable` | A file that was changed or damaged | Tell the person |
| `refused` | Anything else, also an answer that does not fit what was asked; the message says why | Usually a mistake in the app, or the wrong address |

**After `unreachable`, a write may still have happened:** perhaps only the answer was lost. Write the same again.

Reading and writing records may take two minutes, signing in and renewing the access 30 seconds. Both include the transfer, so on a slow line send less at a time. An upload may pause on the way, but not for a whole minute: then Hestia's proxy ends it, which looks like `unreachable`.

A browser does not tell an app why it hides an answer. An address where something other than Hestia runs can therefore come out as `unreachable`, too. So does a server that was set up anew with an empty database: `signOut()` and connecting again helps there, usually at the second attempt: the first one shows that the server has forgotten the app.

## What it does not do

- **It does not merge or queue.** It reports a conflict; it does not solve it, and it has no offline mode.
- **It cannot promise that signing out reaches the server.** `signOut()` forgets the tokens in this browser and ends the access on the server, but waits for it for five seconds at most. If the server was away, a copy of the tokens made earlier would keep working until the person removes the app on Hestia's page.
- **It cannot protect an unlocked page from its own scripts.** A script that gets in can read what the app can read. Load none you don't trust, and set a strict Content Security Policy. Argon2 needs `'wasm-unsafe-eval'` in it.

## What lies on the device

In **IndexedDB**, in the database `hestia-client` of your app's origin, or in a `store` of your own: the tokens, and the key wrapped by the passphrase and the passkey.

Any script on your origin can read the refresh token, and so can whoever has the browser's profile. A cookie is not possible: browsers block them between origins. With the token they can overwrite and delete the app's data on the server until the access ends. They cannot read it: that needs the passphrase or the passkey.

A refresh token works once; a second use looks like theft and ends the access. Two things follow:

- **Several tabs** take turns through [Web Locks](https://developer.mozilla.org/docs/Web/API/Web_Locks_API). Without them (every current browser has them, on `https://` and `localhost`) the package still works, but only the requests of one page take turns. Two tabs that renew at the same moment can then sign the person out.
- **If the answer to a renewal gets lost,** because the connection breaks or the tab is closed, the next request repeats it. That works for a minute; after that it ends in `signed_out`, and the person connects again.

## Tests

`pnpm --filter hestia-client test` runs against the real server, `hestia-core`. That one is AGPL-3.0-only and a development dependency: only `*.test.ts` may import it.

The tests in the repository's `e2e/` folder run this package in Chromium, Firefox and WebKit, with the real IndexedDB, Web Locks and several tabs.
