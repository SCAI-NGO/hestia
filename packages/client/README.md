# hestia-client

How a web app uses a Hestia server from the browser. Apache-2.0, no framework needed. So far it signs in, keeps the access alive, and writes and reads records.

It is not published yet. Inside this repository, add `"hestia-client": "workspace:*"`; it ships its TypeScript source as an ES module.

## Example

```ts
import { createHestia, HestiaError } from 'hestia-client';

const hestia = createHestia({
  server: 'https://hestia.example', // typed by the person
  app: { name: 'Notes', domain: 'example.notes' },
  scopes: ['records'],
});

// Once, on every page load. It picks up the answer if the person is just coming back from Hestia. If it throws
// `unreachable`, the answer usually stays in the address, so that a reload within a minute can still use it.
const result = await hestia.completeSignIn(); // 'signed-in' | 'declined' | 'nothing-to-do'

if (!(await hestia.signedIn())) {
  connectButton.onclick = () => hestia.signIn(); // leaves the page
} else {
  // 16 bytes each, and a body you have encrypted, all in base64url without padding.
  const note = { collection: 'AQEBAQEBAQEBAQEBAQEBAQ', id: 'AgICAgICAgICAgICAgICAg' };
  try {
    const { results } = await hestia.records.write([
      { ...note, base: 0, rev: 1, deleted: false, envelope: 1, body: ciphertext },
    ]);
    if (results[0]?.status === 'conflict') {
      // Another device was faster and nothing was written. `current` is its record; what to do is up to you.
    }
    const { records } = await hestia.records.get([note]); // null for what the server does not have
  } catch (error) {
    if (!(error instanceof HestiaError)) throw error;
    // error.code says what to do, error.message can be shown.
  }
}
```

`createHestia` itself throws a `HestiaError` if the address cannot be one: it must be `https://`, or `http://` for `localhost` and `127.0.0.1`.

**Choosing `rev`:** `base` is the revision you build on, 0 for a new record. `rev` is one more than the highest revision this device has ever seen *or sent* for that record, stored before you send it. `base + 1` is not enough: after a restored backup, or a write whose answer was lost, two different bodies could end up under one revision, and nobody would notice if they were swapped. The example app explains it under [Choosing a revision](../../examples/notes/README.md#the-format).

## Limits

`limits`, `requestBytes` and `answerBytes` are exported, so that an app can split its work before it writes:

| | At most |
|---|---|
| `limits.batchItems` | 100 records in one `write` or `get` |
| `limits.recordBytes` | 2 MiB in one body, before base64url |
| `limits.batchBytes` | 4 MiB in all bodies of one `write`, before base64url |
| `requestBytes` | 6 MiB in the whole request as JSON |
| `answerBytes` | 16 MiB in all bodies of one answer, before base64url |

The package checks the number of records and the size of the request before it sends anything; the server checks the rest. Either way you get `too_large`.

## Errors

| `code` | What it means | What to do |
|---|---|---|
| `signed_out` | There is no access, or it has ended | Offer to connect again |
| `unreachable` | No answer in time, or the server is failing. The access is kept. | Try again later |
| `too_large` | A record, the request or the answer is too large, or there are more than 100 records; nothing was written. Without a `status` if nothing was even sent. | Send fewer records at a time, or a smaller one. Trying the same again is no use. |
| `refused` | Anything else, also an answer that does not fit what was asked; the message says why | Usually a mistake in the app, or the wrong address |

**After `unreachable`, a write may still have happened:** perhaps only the answer was lost. Writing it again then shows a conflict with your own record. Compare `current` with what you sent before you ask the person.

Reading and writing records may take two minutes, signing in and renewing the access 30 seconds. Both include the transfer, so on a slow line send less at a time. An upload may pause on the way, but not for a whole minute: then Hestia's proxy ends it, which looks like `unreachable`.

A browser does not tell an app why it hides an answer. An address where something other than Hestia runs can therefore come out as `unreachable`, too. So does a server that was set up anew with an empty database: `signOut()` and connecting again helps there, usually at the second attempt: the first one shows that the server has forgotten the app.

## What it does not do

- **It does not encrypt.** Hestia stores what you send as it is, and so does this package. Encrypt every body before you write it, and derive the IDs so that they reveal nothing. Keys are your app's business.
- **It does not merge, queue or retry.** It reports a conflict; it does not solve it.
- **It does not end the access on the server.** `signOut()` forgets the tokens in this browser. The server has no endpoint to revoke them yet, so a copy made earlier would keep working.

## Where the tokens are

They lie in **IndexedDB**, in the database `hestia-client` of your app's origin. A cookie is not possible: browsers block them between origins.

This means that any script running on your origin can read the refresh token, and so can whoever has the browser's profile. With it they can read, overwrite and delete the records in your app's domain, until the access ends. What they read is only as safe as your encryption. So load no scripts you don't trust, and set a strict Content Security Policy. You can pass a `store` of your own.

A refresh token works once; a second use looks like theft and ends the access. Two things follow:

- **Several tabs** take turns through [Web Locks](https://developer.mozilla.org/docs/Web/API/Web_Locks_API). Without them (every current browser has them, on `https://` and `localhost`) the package still works, but only the requests of one page take turns. Two tabs that renew at the same moment can then sign the person out.
- **If the answer to a renewal gets lost,** the next one ends in `signed_out`, and the person connects again. This happens when the connection breaks, when the answer takes longer than 30 seconds, and also when the tab is closed or reloaded during a renewal.

## Tests

`pnpm --filter hestia-client test` runs against the real server, `hestia-core`. That one is AGPL-3.0-only and a development dependency: only `*.test.ts` may import it.

The tests in the repository's `e2e/` folder run this package in Chromium, Firefox and WebKit, with the real IndexedDB, Web Locks and several tabs.
