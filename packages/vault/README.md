# hestia-vault

Encrypts what an app stores on a server, and guards the key to it on every device. `hestia-client` uses it for everything it sends; you need this page only to look behind it, to write a client of your own, or to use the package with another server.

> **Not reviewed yet.** The parts are standard ones, but how they are put together has seen no outside audit, only [our own](../../docs/audits/2026-12-23-before-0.1.0-pre.1.md). Made-up data only, until it has.

- Everything runs on the device. A server sees ciphertext, random-looking IDs, sizes rounded up, and wrapped keys.
- The vault's keys are random. No password, passkey or login is ever turned into one; they only wrap it.
- On the device the keys lie wrapped. Unlocked, they are keys that WebCrypto uses and gives to no script.
- WebCrypto does all encrypting; [`hash-wasm`](https://github.com/Daninet/hash-wasm) adds Argon2id and SHA-256 in pieces.

`src/keyring.ts` holds what an app calls, `src/format.ts` the encryption, `src/wrapping.ts` the wrapping of keys. `test-vectors.json` was written by a second implementation, in Python, and the tests check this one against it.

## Conventions

`‖` joins bytes. `u32` and `u64` are unsigned, big-endian. Text is UTF-8. HKDF, HMAC and Argon2 are HKDF-SHA-256, HMAC-SHA-256 and Argon2id. AES-GCM has a 256-bit key, a 12-byte nonce and a 16-byte tag, which follows the ciphertext. "Random" is `crypto.getRandomValues`.

## The content: `hestia-ref-v1`

A vault has a random `vaultId` of 16 bytes and one or more random keys of 32 bytes, numbered from 1. The highest number encrypts. The others stay, to read what was written before the key was changed.

`derive(n, info)` = HKDF of key `n`, salt `vaultId`, info `hestia-ref-v1/` followed by `info`, 32 bytes.

**IDs**, 16 bytes each, always from key 1 so that they never change. `ids` = `derive(1, "ids")`:

- collection: HMAC(`ids`, `0x01` ‖ name), first 16 bytes
- record: HMAC(`ids`, `0x02` ‖ collection ID ‖ key), first 16 bytes

**A record** is `u32(n)` ‖ nonce ‖ AES-GCM, with a random nonce and

- key: `derive(n, "collection/" + name of the collection)`
- plaintext: the JSON text `[key, value]`, for a deletion `[key]`, padded. At most 1 MiB before padding.
- additional data: `hestia-ref-v1` ‖ `vaultId` ‖ collection ID ‖ record ID ‖ `u64(rev)` ‖ `0x00`, for a deletion `0x01`

Padded means: the length as 4 bytes, **little-endian**, the content, then zeros up to 1, 2, 4 … 1024 KiB, and above that to a multiple of 256 KiB.

A reader refuses whatever does not open, and whatever says a key whose ID is not the record's.

**A file** has the ID HMAC(`ids`, `0x03` ‖ `u32(n)` ‖ SHA-256(name) ‖ SHA-256(content)), first 16 bytes. So the same file under the same name is encrypted to the same bytes, and a broken upload can go on; no key ever encrypts two contents. It is `u32(n)`, then the content in pieces of 4 MiB, each AES-GCM with

- key: `derive(n, "blob/" + ID in small hexadecimal)`
- nonce: 7 zero bytes ‖ `u32(number of the piece, from 0)` ‖ `0x01` for the last piece, else `0x00` (the STREAM construction)
- additional data: `hestia-ref-v1` ‖ `vaultId` ‖ ID

An empty file has one empty piece. The size is not padded.

**What stays on the device,** such as a cache or a draft, is `u32(n)` ‖ nonce ‖ AES-GCM of the padded JSON, with the key `derive(n, "local")` and the additional data `hestia-ref-v1/local` ‖ `vaultId` ‖ name.

**The marker** tells devices whose data it is and which key is the present one: `vaultId` ‖ `u32(n)` ‖ HMAC(`derive(n, "marker")`, `vaultId` ‖ `u32(n)`).

## The keys: `hestia-key-v1`

**A package** of keys is `vaultId`, then for each key a random nonce and the key encrypted with AES-GCM. The additional data is `hestia-key-v1/` + purpose ‖ `vaultId` ‖ `u32(number of keys)` ‖ `u32(number of this one)`.

| Purpose | Wrapped by | Lies |
|---|---|---|
| `device` | the device's random lock key | on the device |
| `recovery` | HKDF of the 32 bytes of the recovery key, no salt, info `hestia-key-v1/recovery` | on the server, label `recovery` |
| `device-code` | HKDF of the 32 bytes of the code, no salt, info `hestia-key-v1/device-code` | on the server for ten minutes, label `device.` + 16 bytes HKDF, info `hestia-key-v1/device-label`, in hexadecimal |

The marker lies on the server as well, label `vault`.

**The lock key** is random, one per device. It is itself wrapped, as nonce ‖ AES-GCM, once by the passphrase and, if the person wants, once by a passkey:

- **Passphrase:** Argon2id, 64 MiB, 3 passes, 1 lane, a random salt of 16 bytes, over the passphrase with every non-ASCII space made a plain one and then in NFC. Additional data: `hestia-key-v1/passphrase` ‖ `vaultId` ‖ salt ‖ `u32(KiB of memory)` ‖ `u32(passes)`. At least 12 characters.
- **Passkey:** HKDF of the 32 bytes of the passkey's PRF, no salt, info `hestia-key-v1/passkey`. Additional data: `hestia-key-v1/passkey` ‖ `vaultId` ‖ the passkey's ID.

**As text,** the recovery key is Crockford's base32 with its check character, in groups of four. A device code is `hestia-device:1:` + 32 bytes in base64url + `:` + the server's address.

## The rules around it

- **A passkey must ask who is there:** the authenticator's answer has to say "user verified". A passkey without PRF is refused when it is added.
- **After seven days the passphrase is asked for,** so that nobody forgets it. The app enforces this, not cryptography: whoever has the device *and* the passkey could get round it.
- **Removing all other devices** first ends their access on the server, then makes a new key, deletes the recovery key and every open device code, and writes the new marker. What the other devices have read already stays readable to them. What is written afterwards does not.
- **Whoever finds a marker with a higher number** has been removed, or was away meanwhile, and has to join again before writing.
- **A device keeps the name of the space beside the wrapped keys.** If the server names another one, nothing is read or sent (`other_vault`), until the person takes the vault there with passphrase or passkey (`moveHere`). That works only where there is no data of another vault.
- **Codes, recovery keys and signing out others** ask the server first whether this device has the present key.
- **A file is read twice,** for its ID and for encrypting. If a piece has changed in between, it is not encrypted.
- **A server can go back to an older state** that was valid once. Only the app can notice, by remembering the highest `rev` it has seen of each record.
