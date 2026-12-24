# Client security

How a client protects what people store on a Hestia server, why it is done this way, and what a client of your own should do.

Hestia's server cannot tell whether a client encrypts, or how it guards its key. **All of the protection is the client's work.** Our own library, [`hestia-client`](../packages/client/README.md), encrypts everything and guards the key, and offers no way around that. Two things it cannot do for an app, and leaves to it: **locking when nobody has used it for a while,** and **remembering the highest `rev`** of each record. The example app does the second, not the first. You are free to write another one, in any language: the server treats all clients alike, and everything you need is public.

> **No independent audit yet,** only [our own](audits/2026-12-23-before-0.1.0-pre.1.md). This page describes what we have built, and promises nothing until an independent review has taken place. Until then: made-up data only.

**We take no responsibility for clients that we did not write,** nor for changed copies of ours. If you follow the checklist below, your users get the same protection. If you don't, tell them so.

## How it works

1. **The app's data has a random key of its own.** It is created on the person's first device and is not derived from anything.
2. **Everything is encrypted before it is sent.** The names of records and collections turn into numbers that mean nothing without the key. Sizes of records are rounded up.
3. **On each device the key lies locked.** A passphrase opens it, and a passkey as well if the person wants. Once open, it is in memory only, until the page is closed or locks.
4. **It reaches another device as a code** that one device shows and the other reads, best as a QR code. The code works once, for ten minutes.
5. **A recovery key on paper** is the way back when every device is lost.
6. **When a device is lost,** one step ends the access of all others, signs the person out of Hestia's own page everywhere, and changes the key.
7. **On a device the key belongs to one space.** If somebody else signs in, it is not used.

The exact bytes are in the [format of `hestia-vault`](../packages/vault/README.md), with [test vectors](../packages/vault/test-vectors.json) that a second, independent implementation has written.

## Why it is done this way

| Decision | Reason |
|---|---|
| The key does not come from the login | Whoever guesses the password, or breaks the login with a quantum computer one day, gets ciphertext. The server's own page asks for the password; a hostile server could change that page and read it. |
| No default without a lock | A browser writes its storage to the disk. "Not exportable" stops a script from reading a key, not a thief with the disk. |
| Argon2id for the passphrase | Each guess costs 64 MiB of memory, so that guessing with graphics cards is slow. It cannot save a passphrase that is in a dictionary. |
| Passkeys only with PRF, and only when they check who is there | Without PRF a passkey says "yes" and gives no secret, so nothing would hang on it but a line of code that can be skipped. |
| The passphrase stays, and is asked for every seven days | A fingerprint can be forced, knowledge can be withheld. And a passphrase nobody ever types is forgotten when it is needed. The app checks the seven days, no cryptography does. |
| Codes have 256 random bits | Whoever reads the server's storage cannot guess them. A short code that is typed would need a protocol that stops guessing, and a trustworthy server to count. |
| The revision and the record's ID are bound to its content | A server cannot pass off an old text as new, or one record as another, without being noticed. |
| Files are encrypted in pieces with a mark at the last one | A server cannot cut off the end, or swap pieces. Whoever reads a file in parts has to open the last piece too before believing where it ends. |
| Only symmetric encryption with 256-bit keys | Known quantum algorithms do not break it. Nothing recorded today opens later. |

## Checklist for a client of your own

**Keys**

- [ ] Vault ID and keys come from the system's random generator. No key is derived from the Hestia login, a username or a device's name.
- [ ] A key is never stored, logged, sent or shown unwrapped. In a browser: `CryptoKey`s that are not extractable.
- [ ] No use without a lock. If you leave it out, say so where the person decides.
- [ ] The passphrase has at least 12 characters, is normalised as the format says, and goes through Argon2id with at least 64 MiB and 3 passes. A wrong one and a damaged store look different to the person, but neither says more.
- [ ] A passkey without PRF is refused. You read "user verified" from the authenticator's answer, each time.
- [ ] Whatever changes who can read asks for passphrase or passkey again: another device, the recovery key, a new passphrase, signing out others.
- [ ] The app locks when it was left alone, and forgets the opened key then.

**Data**

- [ ] The server gets ciphertext only: no names, types, titles or tags beside it, not in labels or in IDs either.
- [ ] Every encryption has a new random nonce. The exceptions are the pieces of a file, whose key belongs to that content alone. So check while encrypting that the file is still the one the ID was made from.
- [ ] Whatever does not open is shown as unreadable. It is never taken for deleted, empty or "from before encryption".
- [ ] The length of a file is the server's word until its last piece has opened. Check it before you take "nothing more" for the end.
- [ ] A deletion counts only if it opens too: the server's mark alone may be made up.
- [ ] `rev` grows with everything this device has *sent*, whether or not an answer came. The number is stored before sending.
- [ ] You remember the highest `rev` seen of each record, and tell the person when the server sends a lower one or leaves the record out.
- [ ] A new `epoch` means that the server was restored from a backup, or that the person had your app's data deleted. You compare everything, and ask before you send up again what the server does not have.
- [ ] What you cache on the device is encrypted as well. Mind temporary files, logs, crash reports, notifications and the search of the system.

**Several devices**

- [ ] A new device never creates a second key silently: `vault` on the server says that there is one.
- [ ] Codes go from screen to camera. Don't send them by mail or chat, and don't log what the camera reads. They are deleted on the server once used.
- [ ] After every unlock *and every new sign-in* you check whether the key has changed, before you write, and stop if it has. In between it cannot: changing the key ends every other access first.
- [ ] The name of the space, `space` in the answer that brings the tokens, is kept with the data on the device. If it differs after a sign-in, somebody else has signed in, or the server was set up anew: nothing on the device goes there, neither data nor marker, until the person has shown with passphrase or passkey that it is theirs. Never where there is data already.
- [ ] The same check comes before anything that others depend on: a device code, a recovery key, signing out others. Otherwise a removed device replaces a good recovery key with one that opens nothing.
- [ ] After changing the key the old recovery key is gone. Say so, and offer a new one at once. If making one fails half way, the old one may be gone as well: say that too.
- [ ] Say honestly what cannot be undone: a removed device keeps what it has read.

**Services at home**

- [ ] The link's key is stored encrypted and never shown again. Without the unlocked app there is no connection.
- [ ] The connection is never replaced by another way without the person's say, least of all by one the server can read.
- [ ] After a lost device you suggest a new link.
- [ ] If the encryption runs in a worker, it is one you serve yourself, with no right to the network. It sees the link's key and everything that is said.

**Calls to the internet**

- [ ] You call a provider directly where it lets you, and tell people when Hestia's proxy will read along.
- [ ] Every call names who makes it. What the person wants made by their own computer never goes to Hestia's proxy without their say, not even while it is away. **The SDK does not keep this choice for you:** store it in an encrypted record, and if it or the home is missing, ask instead of taking Hestia. A server can hide a record or bring back an older one.
- [ ] A redirect to another origin takes no keys along, neither the provider's nor Hestia's.

**The app around it**

- [ ] A strict Content Security Policy, no scripts from other addresses, dependencies pinned.
- [ ] Your implementation passes the test vectors, in both directions where it can.
- [ ] You tell people before they start that nobody can reset the key.

## What it does not protect against

- **The app's own code.** Whoever delivers the app, or gets a script into it, can read everything while it is unlocked. That includes the operator of the web server the app comes from. A native program, or a copy of the app you host yourself, reduces this risk.
- **A device that is taken over,** and one that is taken while it is unlocked.
- **A weak passphrase** in the hands of someone who has copied the device's storage. They can guess without limit. A new passphrase does not help against a copy made before: the old one still opens that copy, and browsers may leave old values in their files for a while. Only changing the key does, for what is written afterwards.
- **A device that was signed out, together with a hostile server.** Older keys go on opening old records, so with the server's help it can plant new ones under them.
- **A code or recovery key someone has photographed.** The code for ten minutes, the recovery key until the next one.
- **A server that keeps things back.** It can withhold records and offer an old state. Only a device that has seen the newer one can notice; a new device cannot.
- **What the server sees anyway:** see [What the server sees](plaintext-declaration.md).

## For apps that must resist coercion

Our protocol has a level for people whom others may force to open their device, "C2Duress". Hestia itself cannot reach it for an app, but an app can build on it:

| What such an app needs | State |
|---|---|
| Records padded, so that sizes say little | In place. Files are not padded yet. |
| Nothing readable on the disk | In place for the key and for whatever the app stores with `vault.seal`. The browser may put downloaded files there. |
| Knowledge needed to unlock | In place: don't offer passkeys, and the passphrase is the only way. With a passkey, the seven days are a reminder, not a barrier. |
| Data that expires, with its key | **Missing.** Today one key opens a vault; it would need a key per period, thrown away on time. Deleting removes a record from the server's disk within the hour, but not from its backups. |
| Keys wiped from memory | **Only in part.** A browser gives no control over it. |

An app that says it withstands coercion should not do so on today's version.
