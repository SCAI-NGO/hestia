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
  scopes: ['records'], // and 'blobs' for files, 'link' for services at home, 'proxy' for calls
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

## Whose data it is

`await hestia.space()` names the space the app reaches: 22 characters, the same on all devices of a person, another one for anybody else, `undefined` without an access. The name is for your app's `domain` only and says nothing about the account.

On a server for several people somebody else may sign in, in the same browser. Their space is empty, and looks like a new server.

- **The key is guarded:** the vault remembers the space it was made for. In another one `records` and `blobs` throw `other_vault`, and nothing is sent. A server set up anew looks just the same, so ask the person. If the vault is theirs, `vault.moveHere(proof)` takes it there; it throws `other_vault` again if there is data of another vault.
- **What your app keeps on the device itself is yours to guard:** store the name with it, compare after each sign-in, and upload nothing if it differs.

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
| A server set up anew, or another one | after `other_vault`, and only if the person says the vault is theirs: `moveHere(proof)` |
| Leaving a borrowed device | `signOut()` and `forget()` |

`proof` is `{ passphrase }` or `{ passkey: true }`: whatever changes who can get at the data asks again. The passphrase is each device's own and has at least `shortestPassphrase` characters. With a passkey it is still asked for every seven days (`passphrase_needed`), so that nobody forgets it.

A code holds the server's address as well: `readDeviceCode(text)` gives it, or null if the text is no code. A new device can so be told where to sign in.

`vault.seal(name, value)` and `vault.open(name, bytes)` encrypt what the app keeps on the device itself, a cache or a draft. **Don't put readable data into IndexedDB or the like;** browsers write it to the disk.

**Without WebAssembly on the page.** The passphrase goes through Argon2id, which is WebAssembly, so a page with a Content Security Policy needs `'wasm-unsafe-eval'`. If yours should not have it, hand in `stretch` and do the work elsewhere, such as in a worker with a policy of its own:

```ts
createHestia({
  // …
  // Argon2id, version 1.3, one lane, 32 bytes; `memory` in KiB. `bytes` is the passphrase, already normalised.
  stretch: (bytes, { salt, memory, passes }) => askWorker({ bytes, salt, memory, passes }),
});
```

It must give exactly what Argon2id gives: anything weaker makes the passphrase easy to guess, and a device can't be unlocked with one after being locked with the other. `test-vectors.json` in [`hestia-vault`](../vault) has an example to check against. Services at home have [a way of their own](#without-webassembly-on-the-page). Only files (`blobs`) need the policy in any case.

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

It says *that* something changed, not what, also for this device's own writes. It reconnects by itself. When the access ends, it calls you a last time, so that your next request tells you (`signed_out`), and then ends for good: call it again after `signIn()`. Each tab holds a line of its own, 16 per person and app at most. On `http://localhost` a browser allows six connections per server in all, so many open tabs block each other there; https does not have this limit.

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

## Services at home

With the right `link`, an app reaches what runs on the person's own computer: Ollama, an MCP server, any HTTP API. A small program there, the sidecar, opens a line to Hestia; what the app and it say to each other is encrypted, and **Hestia cannot read any of it.**

```ts
await hestia.link.add(code); // once, from the QR code or the text the program at home shows for this app

const [ollama] = await hestia.services(['llm::ollama']);
const client = new Ollama({ host: ollama.url, fetch: ollama.fetch });
```

Ask by class, never by name. What the person has entered as an address is the same for every app:

| Class | `url` is | So a library gets |
|---|---|---|
| `llm::ollama` | Ollama itself | `url` |
| `llm::openai` | the service without `/v1` | `` `${url}/v1` `` |
| `mcp::http` | the one address of the MCP server | `new URL(url)` |

- **`fetch` and `WebSocket`** behave as the browser's own do, for this one service. So libraries that take a `fetch` work as they are. `url` is a made-up base address for them; nothing else can be reached through it.
- **Everything streams,** in both directions of the WebSocket and in every answer. A request is sent as a whole, 64 MiB at most; a WebSocket message holds 16 MiB.
- **`link.homes()`** says which homes there are, whether they are `online`, and whether this app is `linked`. `services()` leaves out homes that are away.
- **When something fails,** `fetch` throws a `TypeError`, as libraries expect, with the `HestiaError` as its `cause`. If a connection breaks, what was running fails and is not repeated: only the app knows whether it may ask twice.
- **A redirect** within the service is followed. One that leads elsewhere comes back as it is.
- **The link belongs to the vault:** all of the person's devices with this app have it, and locking the vault ends every connection. After `removeOtherDevices`, suggest a new link: the lost device has seen the old key.
- **What the server still sees:** that someone is connected, when, and roughly how much is sent. Lengths are rounded up, times are not.
- **`connect-src`** of your Content Security Policy needs the server with `wss:` as well as `https:`.
- **The official libraries** of OpenAI, Ollama (`ollama/browser`) and MCP run unchanged this way, streaming and giving up included. Those of MCP bring Zod, which tries to make code from text; if your policy forbids that, load a module with `config({ jitless: true })` from `zod` before them, or the browser reports each try.
- **The app can do whatever the service lets it do.** With Ollama this includes deleting models. The person decides at home which services an app gets.

### Without WebAssembly on the page

The encryption of the home link is WebAssembly, so the page needs `'wasm-unsafe-eval'` in its `script-src`. If yours should not have it, start a worker with a policy of its own and hand it in:

```ts
// worker.ts
import { serveNoise } from 'hestia-client/noise-worker';

serveNoise(); // at once, not after an `await`
```

```ts
// On the page. With Trusted Types, the address comes from a policy of yours.
const worker = new Worker(policy.createScriptURL('/worker.js'), { type: 'module' });

createHestia({
  // …
  linkWorker: () => worker,
});
```

| | `Content-Security-Policy` |
|---|---|
| The page | `script-src 'self'; worker-src 'self'`, and `require-trusted-types-for 'script'` if you like. The SDK needs no policy of its own. |
| The answer that brings `worker.js` | `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'` |

- **The worker needs an address of its own.** One made from a `blob:` or `data:` address takes over the page's policy, and WebAssembly is refused again.
- **It needs no network.** The page keeps the connection, and gives the worker one message at a time to seal or to open. So leave `connect-src` out.
- **It may do other work too,** such as `stretch`. `serveNoise` leaves messages alone that are not its own, and your listener should do the same with those that have `hestiaNoise`. While the worker is busy with something else, the home link waits. After ten seconds without a sign the connection is given up (`unreachable`), and the next request opens a new one.
- **`linkWorker` is asked for each connection.** Give the same worker each time, or a new one if yours has died. Starting and ending it is up to you.

## Calls to the internet

Many APIs do not answer a web page. With the right `proxy`, Hestia calls them for the app; with `link`, the person's own computer does. **The app says for each call who makes it.** If a provider does answer browsers, call it directly.

```ts
const routes = await hestia.proxy.routes();
// [{ id: 'k3…', name: 'Cellar', readsTraffic: false, online: true },
//  { id: 'hestia', name: 'Hestia', readsTraffic: true, online: true }]

const { ask, fetch } = hestia.proxy.via('hestia'); // or via(home.id)
if ((await ask('https://api.example.com')) === 'waiting') {
  // The person has to allow it, in Hestia or at home. Tell them, and try again later.
}
const answer = await fetch('https://api.example.com/v1/models', { headers });
```

- **`via(id)`** takes `'hestia'` or the ID of a linked home, and gives an `ask` and a `fetch` for this route. Nothing is asked of the server yet, so call it as often as you like.
- **`fetch`** behaves as the browser's own, for any `https` address the person has allowed, so libraries can take it: `new OpenAI({ fetch: hestia.proxy.via(id).fetch, … })`. A request holds 64 MiB at most, an answer streams. Cookies are not sent. There are no WebSockets.
- **`routes()`** says who can make calls. `readsTraffic` is true for Hestia: **it sees everything, keys included.** Show that to people, and let them decide. Hestia is missing without the right `proxy` or if the server has its proxy switched off.
- **There is no default and no way round.** If the home is away, the call fails with `home_offline`; if its link was removed, with `not_linked`. Do not try `'hestia'` then by yourself: ask the person first.
- **The SDK remembers no choice.** If yours has one, keep it in an encrypted record. When the record or the home is missing, ask again rather than take whatever `routes()` still offers: a server can hide both.
- **Allowed is allowed there:** Hestia and the home each have their own list, so `ask` each route you use.
- **A redirect** is followed if the new address is allowed too. To another origin only harmless headers go along, so no key does.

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

## Room

Whoever runs the server can limit how much each person stores, all apps together. `await hestia.usage()` gives `bytes`, what your app has stored, and `left`, what may still be added, null without a limit. Beside its content each record counts 512 bytes and each file 4 KiB. Without room, writing throws `full`, while reading and deleting go on. A full disk looks the same, whatever `left` says. Keys can always be stored, so adding a device never fails for lack of room.

A person can delete everything an app has stored, on Hestia's own page. The access ends with it, and the next answer to `changes` carries a new `epoch`. A device that still has the data should then ask before it sends everything up again: perhaps it was deleted on purpose.

## Errors

Everything the package throws on purpose is a `HestiaError`; `message` can be shown.

| `code` | What it means | What to do |
|---|---|---|
| `signed_out` | There is no access, or it has ended | Offer to connect again |
| `unreachable` | No answer in time, or the server is failing. The access is kept. | Try again later |
| `full` | There is no room left for this person, or on the server. Nothing was written; reading and deleting go on. | Say so, see [Room](#room) |
| `too_large` | A value, the request or the answer is too large, or there are more than 100 records; nothing was written | Send fewer records at a time, or a smaller one |
| `no_vault`, `locked` | There is no key here, or it is locked | Create, join or restore; unlock |
| `wrong_passphrase`, `weak_passphrase` | It is not the one of this device, or too short for a new one | Ask again |
| `passphrase_needed` | The passkey alone is not enough: a week has passed | Ask for the passphrase |
| `passkey_failed` | The person declined, or this passkey cannot protect a key | Offer the passphrase |
| `vault_exists` | The app has data already, from another device | `join` or `restore` |
| `bad_code` | A code or recovery key that is mistyped, used up, too old or no longer valid | Ask for a new one |
| `key_changed` | This device was removed | `join` or `restore` |
| `other_vault` | The key here is for other data: somebody else is signed in, or the server is a new one | Ask whose vault it is; see [Whose data it is](#whose-data-it-is) |
| `home_offline` | The computer at home is off, or its program is not running | Say so; try again later |
| `target_not_approved` | The person has not allowed this address yet | `ask` of the same route, and tell them where to allow it |
| `not_linked` | The link was deleted at home, or this service was taken out of it | Offer to link again |
| `unreadable` | A file that was changed or damaged | Tell the person |
| `refused` | Anything else, also an answer that does not fit what was asked; the message says why | Usually a mistake in the app, or the wrong address |

**After `unreachable`, a write may still have happened:** perhaps only the answer was lost. Write the same again.

Reading and writing records may take two minutes, signing in and renewing the access 30 seconds. Both include the transfer, so on a slow line send less at a time. An upload may pause on the way, but not for a whole minute: then Hestia's proxy ends it, which looks like `unreachable`.

A browser does not tell an app why it hides an answer. An address where something other than Hestia runs can therefore come out as `unreachable`, too. So does a server that was set up anew with an empty database: `signOut()` and connecting again helps there, usually at the second attempt: the first one shows that the server has forgotten the app.

## What it does not do

- **It does not merge or queue.** It reports a conflict; it does not solve it, and it has no offline mode.
- **It cannot promise that signing out reaches the server.** `signOut()` forgets the tokens in this browser and ends the access on the server, but waits for it for five seconds at most. If the server was away, a copy of the tokens made earlier would keep working until the person removes the app on Hestia's page.
- **It cannot protect an unlocked page from its own scripts.** A script that gets in can read what the app can read. Load none you don't trust, and set a strict Content Security Policy. Argon2, files and the home link need `'wasm-unsafe-eval'` in it, which allows WebAssembly but not `eval`; Argon2 and the home link can also run in [a worker](#without-webassembly-on-the-page).

## What lies on the device

In **IndexedDB**, in the database `hestia-client` of your app's origin, or in a `store` of your own: the tokens, and the key wrapped by the passphrase and the passkey.

Any script on your origin can read the refresh token, and so can whoever has the browser's profile. A cookie is not possible: browsers block them between origins. With the token they can overwrite and delete the app's data on the server until the access ends. They cannot read it: that needs the passphrase or the passkey.

A refresh token works once; a second use looks like theft and ends the access. Two things follow:

- **Several tabs** take turns through [Web Locks](https://developer.mozilla.org/docs/Web/API/Web_Locks_API). Without them (every current browser has them, on `https://` and `localhost`) the package still works, but only the requests of one page take turns. Two tabs that renew at the same moment can then sign the person out.
- **If the answer to a renewal gets lost,** because the connection breaks or the tab is closed, the next request repeats it. That works for a minute; after that it ends in `signed_out`, and the person connects again.

## Tests

`pnpm --filter hestia-client test` runs against the real server, `hestia-core`. That one is AGPL-3.0-only and a development dependency: only `*.test.ts` may import it.

The tests in the repository's `e2e/` folder run this package in Chromium, Firefox and WebKit, with the real IndexedDB, Web Locks and several tabs.
