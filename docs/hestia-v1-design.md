# Hestia v1: Product Design

**Date:** 22 December 2026
**Author:** Lyra, for Chris Tidesson
**Status:** Approved by Chris on the five Gate 1 questions, 22 December 2026 (section 17). Amended on 23 December 2026 with Chris's approval: sections 4.3, 5, 5.1 and 5.2 (ADRs 0021 to 0023)
**Based on:** `hestia-stage-a-analysis.md` (references such as R4 and W3 point there) and `hestia-project-spec.md`

Items marked **(call)** are Lyra's proposals and may be overruled with a recorded reason. Hestia is the name of the software. Hosted products built on it carry their own brand (section 12.1).

## 1. What Hestia is

A small self-hosted server that keeps encrypted data for any app, handles login, relays API calls that browsers block, and lets users reach services on their own computers at home. It cannot read what it stores, nor what passes through the home link.

- **Easy Mode** (main path): one person, one server, no administration.
- **Pro Mode:** organisations, admins and quotas, on the same code and data model.

Hestia contains no chat-specific or AI-specific logic. It serves any app.

**Encryption, merging and adding devices belong to the app**, not to Hestia. Appendix A describes a recommended storage encryption format.

## 2. Changes from the kick-off spec

| Topic | Kick-off spec | Now | Reason |
|---|---|---|---|
| Revisions | One server-assigned number | **Two:** a counter per record and a server sequence | Lets the client bind the revision into the encryption (W3) |
| Cipher | XChaCha20-Poly1305 | **AES-256-GCM through WebCrypto** | Built into browsers, already tested in Chatsundere, no extra library |
| Proxy destinations | Fixed allowlist | **Templates plus user-approved targets** | MCP servers have arbitrary addresses |
| Deletion markers | Minimal marker | **Authenticated marker** | The server cannot invent deletions (W4) |
| Databases | One per organisation | Confirmed, with a connection pool | 1,000 databases measured without trouble |
| Adding devices | Pairing through Hestia | **Sync code (QR) in the app** | Must work with every backend |
| Encryption binding | Organisation, space, domain | **Vault ID chosen by the app** | Data can move between backends without re-encryption |
| Local services | Out of scope | **Home link** (section 9.1) | Chris, 22 December 2026 |
| Branding | Not addressed | **White-label** | Hosted products have their own name |

## 3. Architecture

```
App in the browser (any origin)
  app: keys, encryption, offline queue, merge
  hestia-client: login, records, blobs, change feed
        | HTTPS + OAuth token
        v
Caddy (TLS)
  |-- hestia-core    login, OAuth, records, blobs, admin
  |     control.sqlite        organisations, users, apps, tokens, audit log
  |     orgs/<id>/data.sqlite records, blob index, usage
  |     orgs/<id>/blobs/      encrypted files
  |-- hestia-proxy   relays API calls; no access to the data directory
  '-- hestia-link    passes on encrypted home link traffic; no access to the data directory
        ^
        | outgoing WebSocket, end-to-end encrypted
hestia-sidecar (on the user's computer) --> local services the user has listed
```

- TypeScript on Bun, with the version **pinned**.
- One core process. SQLite's single writer replaces PostgreSQL row locks. Rate limits and change signals live in memory. Revocations live in the control database.
- Running several core processes is out of scope for v1.
- Tenant databases open on demand and close when idle. Each uses about three file handles.
- Durable commits (`synchronous=FULL`) by default. The measured cost is small.

## 4. Data model

Structure: installation → organisation → user → space → app domain → collection → record.

### 4.1 Record

| Field | Set by | Visible to server | Notes |
|---|---|---|---|
| `space`, `domain` | Token | Yes | Never taken from the request body |
| `collection` | Client | As a random-looking ID | HMAC of the name, 16 bytes |
| `id` | Client | As a random-looking ID | HMAC of collection and key, 16 bytes |
| `rev` | Client | Yes | Always increases; see section 5.1 |
| `seq` | Server | Yes | Increases per space and domain; drives the feed |
| `deleted` | Client | Yes | |
| `envelope` | Client | Version number only | Format version |
| `body` | Client | Ciphertext | For deletions: the authenticated marker |
| `receivedAt` | Server | Yes | Day precision, only on deletions, for expiry **(call)** |

Record type, title, timestamps and relationships stay inside the ciphertext.

### 4.2 What the server does with content

The server treats record bodies, blobs and deletion markers as opaque bytes. It checks size, checksum and revision, never meaning. It cannot tell whether an app encrypts properly.

- Appendix A specifies a **reference format** for encryption. `hestia-client` uses it for everything (ADR 0026); other clients are advised to.
- The documentation must not promise that "Hestia encrypts your data". The client does.

**Remaining limits, to be documented for users.** The server sees record counts, sizes, timing and how often each record changes. It can withhold data. A device that has seen newer data detects a rollback. A brand-new device cannot.

### 4.3 Blobs

- Random 128-bit ID, immutable. Apps encrypt in 4 MiB chunks, with position and final chunk bound, so reordering and truncation fail.
- Upload goes to a temporary file. It is checked, flushed, moved into place, then committed to the index.
- Uploads can resume. Unfinished ones expire after 24 hours.
- A blob is uploaded before the record that refers to it, and deleted after that record stops referring to it.
- The index keeps the **day** a blob was completed, and the list shows it. An app can then tell a blob nobody refers to any more from one whose record is still on its way (ADR 0022).
- A download can ask for a part of a blob (HTTP `Range`), so that one encrypted chunk of a large file can be read on its own (ADR 0022).

## 5. API

Base path `/api/v1`. All endpoints except login and discovery need a token.

| Endpoint | Purpose |
|---|---|
| `GET /.well-known/hestia` | Version, limits, mode, features |
| `POST /records/batch` | Atomic batch of writes and deletions |
| `GET /records/changes?since=&bodies=` | Ordered change feed, with or without the bodies |
| `POST /records/get` | Fetch selected records |
| `GET /events` | Live signal: "sequence is now N" |
| `POST /blobs`, `PATCH /blobs/{id}`, `POST /blobs/{id}/commit` | Resumable upload |
| `GET /blobs/{id}`, `DELETE /blobs/{id}`, `GET /blobs` | Download whole or in part, delete, list with size and day |
| `GET /envelopes`, `GET`, `PUT`, `DELETE /envelopes/{label}` | Key envelopes: list, fetch, replace if unchanged, delete |
| `GET /usage` | Usage and limits |
| `GET /export` | All stored bytes and key envelopes of a domain |

### 5.1 Writes

- Each item carries `base`, the revision it builds on, and its new `rev`. The server accepts it only if `base` is the current revision and `rev` is higher. For a record the server does not have, `base` is 0.
- The client chooses `rev` as one more than the highest revision it has **ever seen or sent** for that record. What it sent counts even if the answer was lost, or two different bodies could share one revision. Gaps are therefore allowed. They occur after a restore: the server may be back at revision 3 while a device has already seen 5, so the next write is 6. Without this rule, other devices would mistake a legitimate recovery for a rollback.
- `mode: all` (default): the entire batch succeeds or fails. `mode: each`: items are judged separately, for bulk uploads **(call)**.
- A conflict returns the current record.
- A write whose answer was lost is sent again unchanged. If the first attempt had arrived, the answer is a conflict whose current record has the very revision and body that were sent, which the app takes for success. The server remembers no requests (ADR 0023).
- Limits: 100 items, 4 MiB per batch, 2 MiB per record.

### 5.2 Change feed

- Returns records with `seq` greater than the cursor, in order, one entry per record in its latest state.
- With `bodies=false` it leaves the bodies out and gives only collection, ID, revision, sequence and deletion. The app then fetches what it lacks with `POST /records/get` (ADR 0021).
- **The cursor advances only from this feed, never from a write response.**
- The live signal carries no content. A missed signal is harmless, because clients also check on start, on focus and at intervals.
- Every response carries the instance **epoch**. After a restore the epoch changes. Clients then compare everything, without the bodies at first, fetch what differs, merge, and re-upload what the server lost.
- Restoring a backup must create a new epoch. The restore command does this itself.
- An epoch change does not switch off rollback detection. Records older than what a device has already seen are never applied; the device re-uploads its newer version instead.

### 5.3 Expiry of deletion markers

- Markers are kept for 180 days **(call)**.
- The server publishes the oldest sequence it can still serve completely.
- A device whose cursor is older must do a full comparison. Records it once synced that are now missing are treated as deleted and go to local trash. Records it never uploaded are kept.

## 6. Client SDK

`hestia-client` is the **only supported way** for an app to use Hestia. It covers sign-in, discovery, storage, proxy and home link. It encrypts everything it stores and guards the key (ADR 0026). It contains no merge rules and no knowledge of record types.

**Discovery.** After signing in, an app asks what is available and gets one list:

| Class | Service |
|---|---|
| `hestia::storage` | Records and blobs |
| `hestia::proxy` | CORS proxy |
| `llm::ollama` | Ollama API |
| `llm::openai` | OpenAI-compatible API, e.g. vLLM |
| `mcp::http` | MCP server over HTTP |
| `x::<name>` | Anything else the user defines |

- A class names the **API a service speaks**, not the product. A service can have several. Ollama offers `llm::ollama` and `llm::openai`, so an app that knows only one of them still works.
- An app asks for the classes it supports and ignores the rest.
- Users never see or enter URLs or paths.
- The classes are listed in a short public file in the repository. New ones are added by pull request.

**Using a service.** For home link services, the SDK returns a replacement for the standard `fetch` function and for `WebSocket`. Existing libraries that accept their own `fetch` can be used unchanged, while encryption happens underneath. This must be proven early with an OpenAI, an Ollama and an MCP library.

First version in TypeScript, for browsers and Bun or Node. The protocol is documented so that other languages can follow.

Encryption, the lock on the key and adding devices are in `hestia-vault`, a package of its own that works with any backend (ADR 0026, 23 December 2026; before, they were left to apps). Offline queue and conflict handling live in a **separate sync core**, which is not part of Hestia.

## 7. Accounts and keys

### 7.1 Login

- OPAQUE on Hestia's own page. The server setup is created once, stored, and included in backups.
- OPAQUE is bound to a fixed user ID, never to the username.
- Unknown usernames receive a plausible response, so accounts cannot be probed.
- Passkeys follow after v1 **(call)**.

### 7.2 Key envelopes

- Hestia stores small, labelled, opaque packages for each app domain. An app uses them for wrapped keys.
- Hestia never creates, derives or sees an app's key. **Nothing is derived from the login password or OPAQUE.** Signing in gives access to ciphertext only.
- Packages can carry an expiry time. This supports one-time device setup.
- Replacing one names the revision it replaces, so that of two devices doing it at once the second is told. At most 100 per app domain, 64 KiB each.
- Each app domain has its own key, so one compromised app cannot unlock another.

### 7.3 Organisation recovery

- Off by default. When on, members see it before they store anything.
- The member's app wraps its key for the organisation's public recovery key, using X25519 combined with ML-KEM-768. This is the only place where Hestia needs public-key encryption.
- It works only with apps that support it. The consent page shows whether an app does.
- The private key is generated in the admin's browser and kept offline. It never reaches the server in usable form.
- Clients remember the organisation's public key and warn if it changes. New members confirm its fingerprint through a separate channel, such as the invitation letter.
- Each use is logged. The log shows that a recovery was *requested*. It cannot prove what happened to data already downloaded.

## 8. Apps

- OAuth 2 authorisation code flow with PKCE, and dynamic client registration.
- Registration creates a **pending** app without rights. It expires after 15 minutes without approval. Registration is rate-limited.
- The consent page shows the exact origin, app domain, scopes and proxy targets. It states that the app name is self-declared.
- A second origin for an existing domain needs separate approval with a warning.
- Access tokens: 10 minutes, for one audience and one grant, which says organisation, user, space, domain and scopes; signed with a secret only the server has (ADR 0025). Refresh tokens rotate, and reuse ends the session **(call)**, except for repeating a renewal whose answer was lost, within a minute (ADR 0024).
- CORS headers are sent only to approved origins.
- Scopes: `records`, `blobs`, `proxy`, `link`.

## 9. Proxy

| Target type | Who approves | Example |
|---|---|---|
| Template | Shipped with Hestia, switched on per domain | Known AI providers |
| User target | User, on Hestia's page, per exact origin | An MCP server and its sign-in server |
| Internal target | Operator, in the configuration | Ollama on the home network |

- Optional switch "any public address": Easy Mode only, off by default, with a warning.
- Name resolution is checked and the connection pinned to the checked address. Private, loopback, link-local and metadata ranges are blocked. Redirects are returned, not followed. Chatsundere's code and its 56 tests are the starting point.
- Responses stream without buffering. A client disconnect stops the upstream call.
- Upstream is asked for uncompressed content.
- Keys are passed through, never stored. Bodies, credentials, paths and query strings are never logged.
- **Default: users approve their own targets, and no admin action is needed.** An organisation can instead restrict its members to a list. In practice this matters only in Pro Mode.
- Traffic counts against the quota.
- On hosted instances, the proxy is off by default **(call)**.

### 9.1 Home link

A user runs a small program, `hestia-sidecar`, near a local service. Apps built with the client SDK can then use that service through Hestia from anywhere. No router settings, public address or open port are needed.

**Scope: APIs.** HTTP (including streaming) and WebSocket. Typical cases are Ollama, vLLM, other model servers, and MCP servers over HTTP, for example for home automation. Web interfaces are out of scope. It is not a VPN: it links single services, not networks, and all traffic passes through Hestia.

**There is only one path, and it is fully encrypted.** Hestia never decrypts home link traffic, and there is no switch to change that.

```
App with SDK ===== sealed with the link key =====> Sidecar --> local services
     |                                                |
     '-- sign-in -->  Hestia  <-- sidecar credential -'
              knows: this user has a sidecar called "diimitra"
```

**Two separate secrets**

| Secret | Between | Purpose |
|---|---|---|
| Sidecar credential | Sidecar and Hestia | Proves which user the sidecar belongs to. Cannot decrypt anything. Hestia stores only a hash |
| Link key | App and sidecar | End-to-end encryption and access |

**Linking an app, once**

1. The user opens the sidecar's interface at home and chooses "Link app".
2. The user selects which services this app may use.
3. The sidecar shows a QR code, also as text, with a random 256-bit link key.
4. The app scans it and stores the key like any other record in its **own encrypted storage**. It then syncs to all of the user's devices with that app.

- The key must reach the app the first time without passing through Hestia. Otherwise Hestia could read everything.
- Each app has its own link key, because apps cannot read each other's storage. Deleting the key in the sidecar removes that app immediately.
- Every connection combines the link key with fresh X25519 keys. Recordings stay protected if the key leaks later, and against quantum computers as long as the key stays private.
- Use an established handshake (Noise with a pre-shared key) and an existing, reviewed implementation. No protocol of our own.

**Discovery in two steps**

1. Hestia tells the app which sidecars the user has and whether they are online.
2. The SDK asks each linked sidecar, sealed, which services it offers. The answer contains name, class and a service ID, never the local address.

The SDK merges both into one list. Hestia learns neither service names nor classes. It sees user, app, sidecar, time and volume.

**The sidecar**

- **Interface:** local only, reachable from the home network, protected by a password set at first start. It is never passed through Hestia.
- **Headless mode:** configuration files for power users. If a file is present, the interface shows the settings but cannot change them.
- For each service the user enters a name, a local address and its class. The sidecar tests whether the service answers as that class.
- If the local service needs its own password or key, the sidecar adds it. Apps never learn it.
- Only entered services are reachable. **Within a service nothing is filtered**, and the interface says so when an app is linked.
- Redirects are passed back, not followed.
- MCP session headers and long-running streams pass unchanged. MCP servers that only run as a local program (stdio) need an HTTP bridge.

**What apps are responsible for**

1. Store the link key encrypted; never show it in logs, error messages or exports.
2. Use the SDK. Do not build a shortcut.
3. Decide sensibly what an AI may do on its own. Neither Hestia nor the sidecar checks this.
4. Stop requests when the user cancels.

**Programs without the SDK**, such as Open WebUI, cannot use the home link. Users who need that already have other tools, for example Tailscale. A later option is a client mode for the sidecar that offers a service at a local address on a second computer. It fits the design but is not part of v1 **(call)**.

**Behaviour**

- One connection carries many requests. A slow one must not block the others.
- Streams are passed on without buffering. When the app cancels, the local request stops immediately.
- The sidecar reconnects by itself. If it is offline, the app is told so clearly.
- No content, path or header is logged anywhere.

**Limits and operation**

- Only for the user's **own** apps. Sharing with other people is not part of v1. Every sidecar has an owner in the data model, so sharing can be added later **(call)**.
- Traffic counts against the quota. The number of sidecars and connections is limited.
- Organisations can switch it off for their members.
- On hosted instances it is off by default until the legal review is done, because the host carries other people's communication **(call)**.

**Prior experience.** Chris's Ollama relay has used the same basic design (sidecar, outgoing WebSocket, cancellation) since November 2026. It is written in C# and does not encrypt end to end, so its lessons carry over, not its code.

### 9.2 Interfaces

Every component can be used without a command line.

| Interface | For | Where |
|---|---|---|
| Account | Sign-in, devices, connected apps, usage, proxy targets, sidecars and their status | Hestia |
| Administration | Users, organisations, quotas | Hestia |
| Sidecar | Services, linked apps, activity | At home only |

## 10. Organisations and quotas

- Roles: operator, organisation admin, member, as defined in the project spec.
- Every user belongs to one organisation. Every query runs inside the database of the session's organisation, so a missing filter cannot expose another tenant.
- **Limits per organisation and per user:** stored bytes, record count, proxy traffic. The stricter one applies.
- Charged: ciphertext bytes plus a fixed 512 bytes per record and 4 KiB per blob **(call)**.
- Usage is updated in the same transaction as the write. Uploads reserve their size first.
- When full: new writes fail with usage and limit in the response. Reading, exporting, deleting, and writes that make a record smaller still work.
- Warnings at 80 % and 95 %.
- Suspended users can neither read nor write. Removed users can only export until the grace period ends.

## 11. Threat model

| Attacker | Protected | Not protected |
|---|---|---|
| Stolen disk or backup | Content, keys, tokens (stored hashed) | Metadata; offline guessing of weak login passwords |
| Curious operator | Stored content | Metadata; proxy traffic |
| Actively hostile server | Content of stored records; with the reference format, forged edits, moves and deletions are detected | Withheld data; harmful code on its login page; proxy traffic |
| Hostile server, home link | Content; which services exist; any access without a link key | Disruption; who connects, when and how much |
| Stolen link key or careless app | Services the app was not linked to | Everything the linked services offer, until the key is deleted |
| Malicious app | Other domains' data and keys | Everything in the domain the user approved |
| Other tenant | Everything | Shared load |
| Future quantum computer | Stored content, sync codes, organisation recovery | OPAQUE login; past TLS without hybrid key exchange |

**The app itself is the weak point of any browser encryption.** Whoever serves the app's code could change it to leak keys. Hosting one's own copy reduces that risk.

## 12. Operations

- `docker compose up`, built from source. The setup token appears once in the log.
- Command line: `backup`, `restore`, `verify`, `mode pro`, `org`, `user`.
- Backups use SQLite's online backup and include blobs, the OPAQUE setup and signing keys. They are sensitive even though content is encrypted.
- Tenant databases carry their own schema version and migrate when opened. A failed migration blocks only that tenant.
- `verify` checks blob files against the index.
- No telemetry. Metrics are local and off by default.

### 12.1 White-label

- Name, logo, colours, sender details, support address, imprint and privacy links come from configuration, not code.
- The default brand is Hestia. A hosted product replaces it completely on the login page, consent page and admin interface.
- Two things stay fixed: the link to the source code, which the AGPL requires for a network service, and the technical name in `/.well-known/hestia`, so that apps recognise it.
- A test build with a second brand checks that "Hestia" does not appear in the visible interface.

## 13. Test plan

| Area | Must show |
|---|---|
| Ported tests | Relevant cases from Chatsundere's 648 backend and crypto tests pass or are replaced with a reason |
| Protocol | 1,000 seeded runs with several writers, retries, crashes and expiry. The feed never skips a change and never accepts a stale write. Merge tests belong to the sync core |
| Tenant isolation | Every endpoint, generated from the route table, with foreign identifiers |
| Domain isolation | Two apps in one account cannot see each other |
| Blindness | Planted markers never appear in databases, files or logs |
| Restore | Older backup, new epoch, no data lost that any device still holds |
| Quota | Parallel writes never exceed the limit |
| Proxy | Private addresses, rebinding, redirects, unapproved targets |
| Home link | Services not linked, wrong and deleted keys refused; link keys, service names and classes never visible to Hestia; a swapped service is detected; an app gets only the classes it asked for; altered, repeated and reordered traffic rejected; planted markers never visible to Hestia; cancellation, reconnects, large streams, many parallel requests; real runs against Ollama, vLLM and an MCP server with sessions and streams |
| Organisation recovery | Works when on, impossible when off, key change detected |
| Browsers | Chromium, Firefox, WebKit |

**Performance targets** on a VPS with 2 cores and 2 GB memory: 100-record batch under 50 ms at the 95th percentile. Full pull of the normal profile (25,835 records) under 5 s on the server side. Core under 200 MB memory in Easy Mode. These are targets, not measurements.

## 14. Build order

1. **Walking skeleton:** Compose, setup, login, one app on another origin, one encrypted record there and back. The full data model is in place, including organisation, space, domain and envelopes.
2. **Parallel:** (a) records, feed and quotas, (b) blobs, (c) proxy.
3. **Client SDK:** `hestia-client` with sign-in, discovery, storage and proxy, plus white-label configuration.
4. **Home link:** sidecar with interface and headless mode, link service, SDK support. Independent of the storage work, so it can be built in parallel. It must not delay steps 1 to 3.
5. **Pro Mode:** invitations, roles, admin interface, organisation recovery.
6. **Hardening:** audit, backup and restore, install test.

Apps can start once step 2 works, against the in-memory test double even earlier.

**No real user data before the audit is passed** (Gate 2 in the project spec).

## 15. Reuse from Chatsundere

| Part | How |
|---|---|
| Batch logic, feed, epoch | Port to SQLite with tests |
| Blob validation | Port; replace S3 with files and temporary upload |
| Proxy address checks, headers, streaming | Port nearly unchanged |
| OPAQUE, refresh rotation, revocation | Port; add OAuth, organisations, audience checks |
| Record encryption, padding | Basis for appendix A and the example app |
| Sync engine | Not used. Belongs to apps |

**Licences**

| Part | Licence |
|---|---|
| Server, sidecar | AGPL-3.0 |
| Client SDK, protocol description, list of service classes | Apache-2.0 |

- Apache-2.0 was chosen over MIT because it includes a patent licence, covers contributions and excludes trademark rights.
- Chatsundere's crypto package is LGPL-3.0. Chris states that he is its only author (22 December 2026) and can therefore release reused parts under Apache-2.0. The new repository records this in a short signed note.
- Code from Chatsundere's AGPL services must not enter the SDK without the same check.
- Every SDK dependency must be compatible with Apache-2.0. The build checks this.

## 16. Decisions for ADRs

1. SQLite per organisation, single core process
2. Separate record revision and server sequence
3. Content-neutral server; the reference encryption format lives with the app
4. Deletion markers with 180-day expiry
5. App keys independent of login
6. Thin client, separate sync core
7. User-approved proxy targets
8. Spaces as the owner of data
9. White-label through configuration
10. Hybrid post-quantum wrapping for organisation recovery only
11. Home link: always end-to-end encrypted, one link key per app issued by the sidecar, no filtering within a service
12. Access only through the client SDK, discovery by service class, no user-visible URLs
13. AGPL-3.0 for server and sidecar, Apache-2.0 for the SDK

## 17. Gate 1 answers

| # | Question | Chris's answer |
|---|---|---|
| 1 | New devices | Handled by the app |
| 2 | Proxy targets approved by users | Yes. Admin approval matters only in organisations |
| 3, 4 | Embeddings, text conflicts | Handled by the app |
| 5 | Name | The software is called Hestia. The hosted product gets another name (white-label) |

**Added the same day:** the home link (section 9.1), at Chris's request. HTTP and WebSocket APIs of any local service, including HTTP-based MCP servers, always end-to-end encrypted. Apps find services through the client SDK by class, such as `llm::ollama`. No web interfaces and no URLs.

## Appendix A: Reference encryption format

For apps that store data in Hestia. The server does not check or require it. The exact bytes, and the format of wrapped keys, are in [`packages/vault/README.md`](../packages/vault/README.md) (ADR 0026, 0027).

- Each app creates a random vault ID and a random 256-bit vault key.
- Keys for each collection, record IDs, blobs and deletion markers are derived with HKDF-SHA-256.
- Collection and record IDs are HMACs of their names, 16 bytes each.
- Records use AES-256-GCM through WebCrypto, with a random nonce.
- Bound data: format version, vault ID, collection, record ID, revision. It is not bound to the server, so data can move without re-encryption.
- All records are padded to size steps.
- Deletion markers are encrypted like records, with a mark in the bound data. That authenticates them as an HMAC would, without a second construction.
- Blobs are encrypted in 4 MiB chunks. Blob ID, chunk position and a final-chunk mark are bound.
- Records above 1 MiB are stored as blobs, by the app.
- Test vectors are published with the SDK.

## 18. Kick-off prompt for Claude Code (after approval)

```
Read these files in docs/ in full:
- hestia-v1-design.md (the approved design; it wins in any conflict)
- hestia-stage-a-analysis.md (the evidence behind it)
- hestia-project-spec.md (goals, anti-goals, conventions)

Stage A is complete and Gate 1 is approved. The answers are in section 17.
Do not build encryption, merging or device setup into Hestia.

Reference repository, read-only: https://github.com/symphonic-navigator/chatsundere
at commit 3c9a55b847a603acc00ad6e1a7d5b6668b56d7ee

First write the ADRs from section 16. Then write an implementation plan for step 1
in section 14, the walking skeleton, and build it test-first. Include a small
example app that stores and reads one record encrypted as in appendix A. As a
separate throwaway spike, prove that the SDK's fetch can carry the official
OpenAI, Ollama and MCP client libraries, including streaming. Port tests
before code wherever section 15 names a source. Use synthetic data only. Show me
the running skeleton before you start step 2.
```
