# Hestia Stage A: Analysis of Chatsundere's Data Layer

**Date:** 22 December 2026
**Author:** Lyra, for Chris Tidesson
**Source:** `symphonic-navigator/chatsundere` at `3c9a55b8` (public `master`), read-only
**Companion:** `hestia-v1-design.md`, the product spec derived from this analysis

## Gate 1 summary

**Main finding.** The sync core is far better than "too wired" suggests. The *server* side is small, clean and nearly content-neutral. The wiring is on the *client*: 61 files outside `sync/` import from it, and 58 check the link state. So the plan holds: rebuild the client, but **port the server ideas and their tests instead of inventing new ones**.

**Seven findings that shape Hestia**

1. **The record protocol is worth keeping:** batched compare-and-swap, a gapless pull cursor, an epoch for restored servers, and a contentless "something changed" signal.
2. **Editing needs a connection.** A linked user can create data offline, but cannot edit or delete existing data.
3. **Concurrent edits can lose text silently.** Whole rows are resolved by the device clock, and the losing version is discarded.
4. **The server can roll back or delete records unnoticed.** The design says so openly. Both can be improved cheaply.
5. **The master key is stored on the server, wrapped only by the OPAQUE export key.** Login by password alone depends on it. That conflicts with the post-quantum goal.
6. **A strict proxy allowlist would break MCP.** Users connect arbitrary MCP servers, so destinations must be approvable at runtime.
7. **A synced folder cannot replace the server fully.** OAuth token refresh for MCP needs a real compare-and-swap.

**Decisions by Chris, 22 December 2026**

| # | Topic | Decision |
|---|---|---|
| 1 | New devices | Handled by the client app |
| 2 | Proxy destinations | Templates plus targets the user approves |
| 4 | Conflicting edits | Resolved by the client app |
| 5 | Name | Software: Hestia. Hosted product: another name |

## Method and limits

- Read: client schema, sync engine, crypto package, sync, auth and proxy services, sync design, deferral and follow-up logs.
- Measured: synthetic data sealed with Chatsundere's own code, then stored in SQLite under Bun 1.4.5.
- **Not done:** running the app, checking real user data, testing on a small VPS or a phone, reading every UI file.
- Workload shapes are **assumptions**. Chatsundere has no telemetry, so real distributions are unknown.
- Eidolon was read as a concept note only (`obsidian/synthesis/2026-11-10-eidolon-and-linear-agents.md`). No Eidolon implementation was reviewed.

## 1. Data inventory

### 1.1 Where data lives

| Place | Content | Evidence |
|---|---|---|
| Browser database `chatsundere_client_data` | 29 tables, schema version 38 | `apps/user-client/src/boot/client-data-db.ts`, `ClientDataDb` |
| Browser database `chatsundere` | Local account, link, passkeys, wrapped keys | `packages/crypto/src/db/schema.ts` |
| Separate browser database | Embedding vectors | `boot/knowledge-vectors-db.ts` |
| Server: PostgreSQL | Encrypted records, blob index, accounts | `apps/sync-service/migrations`, `apps/auth-service/migrations` |
| Server: S3-compatible store | Encrypted blobs | `apps/sync-service/src/blobs/s3.ts` |
| Server: Redis | Rate limits, revocations, change signals | `ratelimit/limiter.ts`, `auth/revocation.ts`, `doorbell/` |

### 1.2 Record types and how they behave

The server accepts 19 collections (`packages/shared-types`, `SYNC_COLLECTIONS`).

| Type | Behaviour | Current conflict rule | Recommendation |
|---|---|---|---|
| `messages` | Written once when complete; later bookmark or edit | Newest row wins | Keep; treat an edit as a conflict candidate |
| `pills` (tool results) | Append; summary added later | Grow-only | Keep |
| `chats` | Small, edited often | Newest row wins | Merge per field |
| `personas` | Long user-written text | Newest row wins | Keep both on conflict |
| `documents`, `libraries` | Long text | Newest row wins | Keep both on conflict |
| `memoryJournal` | State only moves forward | Furthest state wins | Keep |
| `memoryBody` | Versioned, five kept | Highest version wins, else recomputed | Keep |
| `compactionCheckpoints` | Immutable | No-op | Keep |
| `seedTemplates` | Editable, but treated as immutable | No-op: **pulled edits are dropped** | Newest wins, or keep both |
| `settings` | One row | Server wins, with a replay guard | Merge per field |
| `providers`, `mcpServers` | Small, contain sealed secrets | Newest row wins | Keep |
| `mcpOAuthGrants` | Rotating tokens | Server wins, strict compare-and-swap | Keep; needs the server |
| `mindspaces`, `personaAvatars` | Small | Newest row wins | Keep |
| `artefacts`, `attachments` | Record plus blob | Newest row wins | Keep |
| `vectors` | Can be recomputed | Pulled vectors are skipped | Sync properly, one bundle per document |

Rules: `apps/user-client/src/sync/resolution.ts`, `resolveConflict`.

**Not synced today:** projects, project files and their revisions, trash, voice cache, drafts. Project sync was still an open decision (`follow-ups-index.md`, 2026-10-09).

### 1.3 Corrections to earlier assumptions

- The code contains **no bi-temporal fact memory**. A search for it finds nothing. Memory is a journal plus a versioned prose body.
- `vectors` are uploaded by the initial backfill (`sync/backfill.ts`), but receiving devices skip them and compute their own (`sync/apply.ts`, `applyUpsert`). They use quota for nothing. **Synced embeddings are intended but do not work today.** A vector takes 497 bytes, so syncing them properly is cheap: about 0.5 MB per 1,000 text chunks before encryption.

## 2. Access patterns

### 2.1 When data is written

- A streaming reply is **not** saved to sync per token. The message and its tool results are queued once, on completion (`state/stream-manager.store.ts`).
- The local write and the outgoing queue entry commit together, so a crash cannot separate them (`sync/enqueue.ts`).
- The queue stores no content. Repeated edits to one record collapse into one upload.
- Limits: 100 records or 4 MiB per upload, 2 MiB per record, 32 MiB per blob, 2 GiB per account (`sync-service/src/env.ts`).

### 2.2 Measurements

Synthetic vaults, two CPU cores, fast disk, durable commits. **A small VPS will be slower.**

| Profile | Chats / messages | Records | Median record | 99th percentile | Database | Encrypt all | Import all | Full pull |
|---|---|---|---|---|---|---|---|---|
| Light | 40 / 1,000 | 1,336 | 1.1 kB | 25 kB | 4.5 MB | 0.3 s | 0.03 s | 7 ms |
| Normal | 400 / 20,000 | 25,835 | 1.1 kB | 19 kB | 85 MB | 5 s | 0.7 s | 92 ms |
| Heavy | 1,500 / 100,000 | 129,075 | 1.1 kB | 19 kB | 429 MB | 28 s | 5.4 s | 0.5 s |

| Operation | Result |
|---|---|
| Commit of 100 records | 2 ms median, 18 ms at the 99th percentile (heavy) |
| Commit of one 3 kB record | 0.12 ms |
| Pull of new records | 0.02 ms |
| Deriving one hidden record ID | 0.08 ms |
| Opening 1,000 tenant databases | 2.1 s, 185 MB memory, about 3 file handles each |
| Opening, querying and closing one | 0.13 ms |
| Schema change across 1,000 databases | 1.2 s |
| Padding **every** record | 43 to 44 % more storage |

**What this means**

- SQLite is fast enough by a wide margin. Encryption on the client is the slow part, not storage.
- One database per organisation is practical, but connections must be pooled and closed when idle.
- Attachments and images, not text, will use up the quota.

## 3. Sync and cryptography

### 3.1 Strengths to carry over

| Mechanism | Why it matters | Evidence |
|---|---|---|
| Compare-and-swap inside one locked batch | No lost updates between devices | `records/store.ts`, `applyBatch` |
| Cursor advances only by pulling | Never skips another device's write | `sync/watermark.ts`, sync design §12.2 |
| Instance epoch | Detects a restored or reset server; clients re-upload what it lost | `sync/recovery.ts` |
| Contentless change signal | Sends only a number, never content | `doorbell/publish.ts` |
| Immutable blobs, uploaded before their record | No record points to a missing file | `sync/worker.ts`, blob routes |
| Failed records never change local data | One bad record cannot block sync | `sync/apply.ts` |
| Deletion routed to a 30-day local trash | Limits damage from mistaken mass deletion | `sync/apply.ts`, `applyTombstone` |
| Hidden record IDs, separate keys per collection | Limits what the server learns | `packages/crypto/src/sync-envelope` |

The services and the crypto package have **648 tests** by static count: sync 141, auth 225, proxy 56, crypto 226. They are the most valuable thing to port.

### 3.2 Weaknesses

| # | Finding | Effect | Evidence |
|---|---|---|---|
| W1 | Edits and deletes need a reachable server | Read-mostly when offline | `sync/gate.ts`, `isClass2Allowed`; `SyncOfflineError` |
| W2 | Newest row wins, using device clocks | Silent loss of text; a wrong clock wins | `sync/resolution.ts`, `lww` |
| W3 | The revision is not bound into the encryption | An old version can be replayed; new devices cannot tell | `sync-envelope/seal.ts`, `buildAad`; sync design §6.2 |
| W4 | Deletion markers are not authenticated | A hostile server can invent deletions | Sync design §6.2 |
| W5 | Collection names are readable by the server | It sees how many messages, personas and memories exist | `sync_records.collection` |
| W6 | Only five collections are padded | Sizes of all other records are visible | `PADDED_COLLECTIONS` |
| W7 | Deletion markers are kept forever | Unbounded growth | Sync design §19 |
| W8 | Clients must search for the record a deletion refers to | Slow mass deletion, since mitigated by a cache | `sync/apply.ts`, `findKeyByBlindId` |
| W9 | Master key wrapped by the OPAQUE export key on the server | Password-only login; not post-quantum | `packages/crypto/src/amk.ts`; `auth-service/src/routes/login.ts` |
| W10 | A quota column exists per user, but the sync service uses one global value | No real per-user quota | `users.storage_quota_bytes`; `ACCOUNT_QUOTA_BYTES` |
| W11 | Token audience is ignored | One token works for every service | `auth/verify-token.ts` |
| W12 | Records over 2 MiB do not sync | Large documents are left out | `MAX_RECORD_BYTES`; sync design §19 |

**W3 has a simple cause.** The server assigns one account-wide number *after* encryption, so the client cannot include it. If each record has its own counter, the client knows the next value in advance and can bind it.

### 3.3 Operational lessons

- **Pin Bun.** Bun 1.5.0 rejected the signing key format in use and would have broken every login (`STATUS-CLIENT-ONLY.md`, 20 December 2026).
- **Persist the OPAQUE server setup** and include it in backups. An early version regenerated it at every start.
- **Bind OPAQUE to a fixed ID, not the username.** Renaming users needed a migration to repair (`0005_add_opaque_client_identifier.sql`).
- **Do not depend on one storage product.** The MinIO image vanished from Docker Hub and broke fresh installs.
- **Never compress proxied responses.** Decoding mismatches broke short replies (`proxy/headers.ts`).

## 4. Requirements

| ID | Requirement | From | Priority | Owner |
|---|---|---|---|---|
| R1 | Atomic batches with compare-and-swap per record | 3.1 | Must | Hestia |
| R2 | Gapless, resumable change feed | 3.1 | Must | Hestia |
| R3 | Epoch, and client-driven recovery after a restore | 3.1 | Must | Both |
| R4 | Per-record revision, bound into the encryption | W3 | Must | Both |
| R5 | Authenticated deletion markers | W4 | Must | Client app |
| R6 | Opaque collection identifiers | W5 | Must | Client app |
| R7 | All records padded | W6 | Should | Client app |
| R8 | Full offline editing | W1 | Must | Client app |
| R9 | No silent loss of user-written text | W2 | Must | Client app |
| R10 | Deletion markers expire safely | W7 | Should | Hestia |
| R11 | Large records move to blobs automatically | W12 | Should | Client app |
| R12 | Quotas per organisation and per user | W10, Chris | Must | Hestia |
| R13 | Tokens limited to one app domain and scope | W11, Chris | Must | Hestia |
| R14 | Domain key never depends on OPAQUE | W9 | Must | Both |
| R15 | Proxy supports user-approved targets | MCP | Must | Hestia |
| R16 | Upload to temporary storage, then publish. Avoids a narrow race where two uploads with the same ID overwrite each other | Code review | Must | Hestia |
| R17 | Works for files with version checks | Eidolon, projects | Must | Both |
| R19 | White-label branding | Chris | Must | Hestia |

**Eidolon.** Its core needs optimistic version tokens for every write. Chatsundere's project files already separate metadata from content, so that a rename does not upload the content again. Both map onto records and blobs without special server support.
