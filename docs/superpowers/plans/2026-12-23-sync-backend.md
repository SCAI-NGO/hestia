# Sync Backend Implementation Plan (design, step 2, first half)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Hestia that runs on Chris's own server and that an app with several devices per person can be developed against: change feed, live signal, files, key envelopes, and apps that can be removed.

**Architecture:** Everything stays in the one core process. The feed reads the existing index; the live signal is a server-sent event stream fed from memory after each commit; blob parts go straight to a file, and only starting and committing an upload touches SQLite. The SDK gets one method per endpoint and no sync logic.

**Tech Stack:** as built in step 1 (Bun 1.4.5, Hono, bun:sqlite, Valibot, React for Hestia's pages). No new runtime dependency.

**Spec:** [docs/hestia-v1-design.md](../../hestia-v1-design.md), sections 4.3, 5, 7.2, 8 and 12, as amended on 23 December 2026 (ADRs 0021 to 0023).

**State:** the package was approved by Chris on 23 December 2026, with a security audit and its fixes before the tag `v0.1.0-pre.1`. It is carried out in one session, task by task (superpowers:executing-plans). It starts from the finished walking skeleton (pull requests 2 to 12).

## For Chris: what is in, what is not

| Today | Task |
|---|---|
| Fetch what changed, with or without content; bulk upload | 1 |
| "Something changed" within a second on every device | 2 |
| Files up to 1 GiB, resumable, with day and partial download | 3, 4 |
| Key envelopes, for apps that set up new devices | 5 |
| Remove an app, and signing out that really ends the access | 6 |
| Sign-in safe on a public server: limit per name, grace for a closed tab, HSTS, `__Host-` cookie | 7 |
| The client library as a file an app can install, tried with two devices | 8 |
| Running behind an existing Traefik, from ready-made images | 9 |

| Later | Why it can wait |
|---|---|
| CORS proxy (design, section 9) | **The next package,** built together with the home link. For C2Zero it must be possible to switch it off, and the plaintext declaration must name it. Sync does not need it. An app that calls AI providers straight from the browser will, for those that refuse browsers |
| Quotas and warnings | One person on their own server. Usage can be counted from what is stored, so nothing is lost by waiting |
| Expiry of deletion markers | First due 180 days after the first deletion. The feed already carries `oldest`, so apps are built for it now |
| Backup, restore, export | **Until then, made-up data only, and a later version may not read it** |
| Signing key apart from the database (open point 3) | Before the audit |
| Data that expires together with its key (C2Duress) | Needs a key per period; the format has room for it, as each body names its key |
| Padding for files | Their exact size is visible until then |
| Signing out one single device | "All others" covers the lost one. Needs names for devices, which the server must not see |
| Red warnings on Hestia's pages when a protection is switched off: what is unsafe, why, how to fix it (Chris, 23 December) | There is nothing to switch off yet; the home program comes first |
| Client integrity for web apps, images that can be rebuilt bit by bit | Missing for the C2Zero label (`docs/threat-model.md`) |
| Proxy, home link, Pro Mode, in-memory test double | As in the design, section 14 |

**Not part of Hestia at all:** offline queue and merging. They belong to the app or to the separate sync core (design, section 6). For chatsuki, that is work on its side. **Encryption and setting up a device came into the SDK on 23 December, on Chris's word** (ADR 0026); the tasks below were written before.

### What Kumbukumbu's sync core asks of Hestia

Chris, 23 December 2026: the Eidolon core becomes part of the app that follows Chatsundere, so its way of reading and writing counts. Read in `packages/eidolon-core/src` of kumbukumbu at `3bfb579`.

| The core (`RemoteApi`, `engine.ts`) | On Hestia |
|---|---|
| `versions(since)`; a full list at start, when visible again and hourly | `changes` with `bodies: false`, since the last cursor. The cursor skips nothing, so the hourly full list is not needed |
| `read(path)`, only where the version differs | `records.get` |
| `put(path, content, base)` with a conflict that carries the current content | `records.write` with `base` |
| `remove(path, base)` | A write with `deleted: true` |
| `move(from, to)`, where the server rewrites the links | One `write`: the app rewrites links itself. At most 100 records are moved in one piece |
| `readFile`, `putFile`; a policy which files a device keeps | A blob, and a record that names it with its size |
| The hint "changed" over a WebSocket, polling as a fallback | `onChange` |

**An adapter has to do three things, on the app's side:** keep a local table from record ID and revision to path and content hash, as Hestia sees neither; give notes a fixed random ID instead of deriving it from the path, or moving a large folder breaks the limit of 100; and keep old versions in records of their own. A note stored with ten old versions inside writes about three times as much per save (154 kB against 54 kB, measured with a 10 kB note).

## Global Constraints

- British English everywhere in the repository. SPDX header in every source file: `AGPL-3.0-only` in `apps/`, `e2e/`, `tools/`; `Apache-2.0` in `packages/`, `examples/`.
- Synthetic data only.
- Organisation, space and domain come from the token, never from the request. Every new route under `/api/v1` gets its line in `apps/core/src/isolation.test.ts`.
- Never log bodies, tokens, paths or query strings.
- A released schema step is never edited; changes are new steps in `apps/core/src/db/tenant.ts` or `control.ts`.
- Limits, exact: 100 items per batch, 4 MiB per batch, 2 MiB per record, 16 MiB of bodies per answer (ADR 0019).
- `README.md`, `CHANGELOG.md` and `packages/client/README.md` change with the task that changes what they say.
- One commit per task on one branch and one pull request, merged only when every check is green and Chris has said yes. (Split by task it would be nine stacked pull requests for one evening.)

## Review Focus

- **A write lands while a device pages through the feed:** the record moves to a higher `seq` and must still arrive; none may be skipped. Test in Task 1.
- **The live connection is up but the network died without a word** (a phone that slept): the app must learn of changes when it wakes. Test in Task 2.
- **An upload that breaks off in the middle of a part, and a server restart before it goes on:** it continues from what is really on disk and ends with the right bytes. Test in Task 3.
- **Two devices replace the same key envelope at once:** one of them must be told, or a device is locked out of its data. Test in Task 5.
- **A tab is closed during a renewal, and its lost successor token turns up later:** the person stays signed in, and a thief's copy still ends the access. Test in Task 7.

## Files

| File | Responsibility |
|---|---|
| `packages/protocol/src/wire.ts` | All new shapes and limits |
| `apps/core/src/records/{store,routes}.ts` | Feed and `mode: each` |
| `apps/core/src/events/{signals,routes}.ts` | Who is listening, and the stream |
| `apps/core/src/blobs/{files,index,routes}.ts` | Bytes on disk; rows; HTTP |
| `apps/core/src/envelopes/{store,routes}.ts` | Key envelopes |
| `apps/core/src/oauth/{tokens,routes}.ts`, `apps/core/src/auth/apps.ts` | Grace, revocation, list of apps |
| `apps/core/web/src/Apps.tsx` | "Connected apps" on Hestia's page |
| `packages/client/src/{records,events,blobs,envelopes}.ts` | One SDK file per area |
| `compose.traefik.yaml` | Behind an existing Traefik |

---

### Task 1: Change feed and bulk writes

**Files:** modify `packages/protocol/src/wire.ts`, `apps/core/src/records/store.ts`, `apps/core/src/records/routes.ts`, `apps/core/src/isolation.test.ts`, `packages/client/src/records.ts`, `docs/hestia-v1-design.md`; test beside each.

**Interfaces, produced:**

```ts
// protocol
export const RecordHead = v.object({ collection, id, rev, seq, deleted });      // StoredRecord without envelope and body
export const ChangesResponse = v.object({
  epoch: v.string(),
  records: v.array(v.union([StoredRecord, RecordHead])),
  next: v.number(),    // the cursor to send as `since` next time
  more: v.boolean(),
  oldest: v.number(),  // a cursor below it needs a full comparison (design, 5.3); 0 until markers expire
});
export const BatchRequest = v.strictObject({ items, mode: v.optional(v.picklist(['all', 'each']), 'all') });
// core, store.ts
export function readChanges(db: Database, scope: RecordScope, since: number, bodies: boolean): Omit<ChangesResponse, 'epoch'>;
export function applyBatch(db, scope, items, today, mode: 'all' | 'each'): WriteResult[];
// client
changes(options: { since: number; bodies?: true }): Promise<Changes<StoredRecord>>;
changes(options: { since: number; bodies: false }): Promise<Changes<RecordHead>>;
write(items: WriteItem[], options?: { mode?: 'all' | 'each' }): Promise<BatchResponse>;
```

`GET /api/v1/records/changes?since=<n>&bodies=<true|false>`. A page has at most 200 records with bodies and 8 MiB of them, or 1,000 without. The first record of a page always goes, whatever its size. `since` must be a safe integer from 0; an unknown parameter is `400 bad_request`.

- [ ] **Step 1: Write the failing store tests.** Port the cases of Chatsundere's `pullSince` tests first (header comment as in `store.test.ts`), then:

```ts
test('gives each record once, in its latest state, in the order of seq', …)      // write 1, 2, then 1 again: ids 2, 1
test('a page ends after 200 records, or 1,000 without bodies, and says more', …)
test('a page ends before 8 MiB, but one record always goes', …)                  // 2 MiB each: 4 on the first page
test('a record written while a device is paging still arrives', …)               // rewrite one of page 1 after reading it: on the last page
test('deletions are in the feed', …)
test('without bodies there is neither body nor envelope', …)
test('nothing new: records [], next = since, more false', …)
test('mode each writes what fits and reports the rest', …)                        // [ok, conflict, ok], records 1 and 3 stored
test('mode each still writes nothing if its conflicts exceed 16 MiB', …)         // answer_too_large
```

- [ ] **Step 2: Run them.** `pnpm --filter hestia-core test` fails: `readChanges` is not exported.
- [ ] **Step 3: Implement `readChanges` and `mode`.** Read the epoch, the page and `next` in one transaction. No new index (ADR 0021).
- [ ] **Step 4: Route tests, then the route.** `mode: each` answers 200 whatever the items' fate; `all` stays 200 or 409. Isolation line: a stranger gets `{ records: [], next: 0, more: false, oldest: 0 }`.
- [ ] **Step 5: SDK, test first,** against the real server: `changes` refuses an answer whose `records` are not in rising `seq` above `since` with `refused`.
- [ ] **Step 6: Amend section 5.1 of the design** (open point 5): "The client chooses `rev` as one more than the highest revision it has ever seen **or sent** for that record."
- [ ] **Step 7:** `pnpm check` is green. Commit "Tell devices what has changed".

### Task 2: Live signal

**Files:** create `apps/core/src/events/signals.ts`, `apps/core/src/events/routes.ts`, `packages/client/src/events.ts` with tests; modify `apps/core/src/app.ts`, `apps/core/src/main.ts`, `records/routes.ts`, `tools/compose-check.sh`.

**Interfaces:**

```ts
export class Signals {
  subscribe(scope: OrgScope, listener: (seq: number) => void): () => void;   // OrgScope = RecordScope & { orgId }
  publish(scope: OrgScope, seq: number): void;                               // after the commit, never inside it
  close(): void;
}
// client: calls back when something may have changed; returns how to stop
onChange(listener: () => void): () => void;
```

`GET /api/v1/events` answers `text/event-stream`. Each event is `data: {"epoch":"…","seq":12}`: one at once with the current state, then one per commit. A comment line every 25 seconds keeps it open. The stream ends when its access token expires or its access is ended, so that a removed app hears nothing more. At most 16 streams per person and domain; the oldest goes.

- [ ] **Step 1: Failing server tests:**

```ts
test('says at once where the feed stands', …)
test('a write reaches every listener of the same space and domain, and no other', …)
test('a refused batch is no signal', …)
test('the stream ends with its token', …)            // moved clock, 600 s
test('the event holds epoch and seq, nothing else', …)
```

- [ ] **Step 2: Run them,** they fail with 404. **Step 3: Implement** with a `ReadableStream`. `main.ts` calls `signals.close()` before `server.stop()`. The isolation test needs a way to try a stream: read the first event, then cancel.
- [ ] **Step 4: Failing SDK tests, then `onChange`.** It uses `fetch`, since `EventSource` cannot send a token. It calls the listener on every event, on each new connection, and on `visibilitychange` and `online`. It reconnects after 1 s, doubling to 5 minutes, with random spread. Without a byte for 60 seconds it drops the connection and starts anew:

```ts
test('two clients: a write of one calls the listener of the other', …)
test('a silent connection is replaced after 60 seconds', …)
test('coming back to the page calls the listener', …)
test('after stop() nothing is called and nothing reconnects', …)
test('an ended access stops the attempts', …)        // no request after the 401 of the renewal
```

- [ ] **Step 5:** `tools/compose-check.sh` opens the stream through Caddy, writes, and expects the event within 2 seconds: `encode` must not hold it back.
- [ ] **Step 6:** `pnpm check` and the compose check are green. Commit "Tell devices at once that something has changed".

### Task 3: Blobs on the server

**Files:** create `apps/core/src/blobs/{files,index,routes}.ts` with tests; modify `db/tenant.ts`, `config.ts`, `http/cors.ts`, `oauth/clients.ts` (offer the scope `blobs`), `wire.ts`, `isolation.test.ts`.

**Interfaces:**

| Request | Answer |
|---|---|
| `POST /blobs` `{ id, size }` | `{ received }`. Again with the same ID and size: how far it is, so this is also how to resume. Another size, or a completed blob: 409 `blob_exists` |
| `PATCH /blobs/{id}`, header `Upload-Offset`, at most 5 MiB of raw bytes | `{ received }`; at another offset 409 `wrong_offset` with `received` |
| `POST /blobs/{id}/commit` `{ sha256 }` | `{ id, size, day }`. Again after success: the same. Wrong bytes: 409 `wrong_checksum`, and the upload is gone |
| `GET /blobs/{id}` | The bytes, `ETag` from the checksum; one `Range` gives 206, one outside 416 |
| `GET /blobs?after=<id>` | `{ epoch, blobs: [{ id, size, day }], more }`, 1,000 per page, by ID |
| `DELETE /blobs/{id}` | 204, also if there is none |

- Schema step 2: `ALTER TABLE blobs ADD COLUMN day INTEGER NOT NULL DEFAULT 0`; `CREATE TABLE uploads (space TEXT, domain TEXT, id BLOB, size INTEGER, started_at INTEGER, PRIMARY KEY (space, domain, id)) STRICT`, all `NOT NULL`.
- Files: `orgs/<org>/blobs/<scope>/<id>` and `orgs/<org>/uploads/<scope>/<id>`, where `<scope>` is the first 32 hex digits of SHA-256 over space, a zero byte and domain. Apps choose their IDs, so two domains may choose the same one.
- `HESTIA_MAX_BLOB_BYTES`, default 1073741824; discovery lists it and the part size.

- [ ] **Step 1: Failing tests.** Port the relevant cases of Chatsundere's `sync-service` blob tests (design, section 15), then:

```ts
test('parts add up to the blob', …)
test('a part that breaks off counts only as far as it is on disk, also after a restart', …)
test('two parts for the same offset at once: one is written', …)
test('more bytes than announced are refused', …)                     // 413 too_large
test('a wrong checksum leaves neither blob nor upload', …)
test('a crash between moving the file and the index leaves nothing behind', …)   // start() removes files without a row
test('an upload ends after 24 hours', …)
test('bytes 4194320-8388639 give exactly these', …)
test('the same ID in two domains is two blobs', …)
```

- [ ] **Step 2: Run them,** they fail. **Step 3: Implement.** The length of the file is what has been received; no row changes per part. Commit: hash the file as a stream, `fsync` file and folder, rename, then insert the row and drop the upload in one transaction. Delete: first the row, then the file. File work stays outside `tenants.use`, which is synchronous. A lock in memory per upload.
- [ ] **Step 4:** CORS allows `Upload-Offset` and `Range`, and exposes `Content-Range`. Test that all six routes answer an approved origin.
- [ ] **Step 5:** `pnpm check` is green. Commit "Keep files for apps".

### Task 4: Blobs in the SDK

**Files:** create `packages/client/src/blobs.ts` with test; modify `client.ts`, `index.ts`, `http.ts`.

```ts
export interface Blobs {
  /** Resumes by itself if an earlier attempt with this ID broke off. */
  upload(id: string, content: Blob, onProgress?: (sent: number) => void): Promise<BlobInfo>;
  download(id: string, range?: { start: number; end: number }): Promise<ArrayBuffer>;   // end is exclusive
  list(after?: string): Promise<{ epoch: string; blobs: BlobInfo[]; more: boolean }>;
  delete(id: string): Promise<void>;
}
export interface BlobInfo { id: string; size: number; day: number }
```

- [ ] **Step 1: Failing tests** against the real server: a round trip of 12 MiB; a connection cut during the second part, then `upload` again sends only the rest; a range; `download` of a missing blob throws `refused` with status 404; content that changed under the same ID ends in `refused`.
- [ ] **Step 2: Implement.** SHA-256 over the whole content is needed at the end; WebCrypto has no incremental hash, so compute it with `@noble/hashes` (MIT, audited, pinned exactly, passes `pnpm licences`). Parts of 4 MiB, one after another.
- [ ] **Step 3:** One e2e test uploads and downloads 12 MiB in all three browsers. `pnpm check` and `pnpm e2e --trace off` are green. Commit "Let apps send and fetch files".

### Task 5: Key envelopes

**Files:** create `apps/core/src/envelopes/{store,routes}.ts`, `packages/client/src/envelopes.ts` with tests; modify `db/tenant.ts`, `wire.ts`, `isolation.test.ts`, design section 5.

The design names no endpoint (gap 4 of the first plan). `GET /envelopes` lists `{ label, rev, expiresAt }`; `GET`, `PUT` and `DELETE /envelopes/{label}`. `PUT` takes `{ base, body, expiresAt? }` and answers `{ rev }` or 409 with the current envelope. Labels match `^[a-z0-9._-]{1,64}$`, bodies have at most 64 KiB, a domain at most 100. Scope `records`. Schema step 3 adds `rev INTEGER NOT NULL DEFAULT 1`.

- [ ] **Step 1: Failing tests:** `two devices replacing one envelope: the second gets 409 with the current one`; `an expired envelope is gone from GET and from the list`; `the 101st is refused`; `an expired one makes room`; isolation for all four routes.
- [ ] **Step 2: Implement,** SDK as `hestia.envelopes.{list,get,put,delete}`.
- [ ] **Step 3:** Add the four endpoints to the design's table. `pnpm check` is green. Commit "Keep key envelopes for apps".

### Task 6: Remove an app

**Files:** create `apps/core/src/auth/apps.ts`, `apps/core/web/src/Apps.tsx` with tests; modify `oauth/routes.ts`, `oauth/clients.ts`, `web/src/Home.tsx`, `packages/client/src/oauth.ts`, `e2e/walk.spec.ts`.

- `GET /auth/apps` gives `[{ grantId, appName, origin, domain, since }]`, `POST /auth/apps/end` takes `{ grantId }`. Both need the session; the second passes `sameOrigin`, as all of `/auth` does.
- `POST /oauth/revoke` (RFC 7009) takes a refresh token and answers 200 whatever it was. Discovery names it. `signOut()` calls it, and forgets the tokens even if the server cannot be reached.
- The page says what removing does: "This app can no longer reach your data on Hestia. What it has stored here stays." Look as in Kumbukumbu (ADR 0016).

- [ ] **Step 1: Failing tests:** a removed app's access token is refused on the next request, its refresh token too, its live stream ends; another person's `grantId` answers 404 and ends nothing; the same app connects again after a new approval; `signOut()` ends the grant.
- [ ] **Step 2: Implement.** Ending a grant goes through `endGrant`, which also tells `Signals`.
- [ ] **Step 3:** e2e: connect, remove on Hestia's page, the app says it is signed out. Remove "cannot be removed yet" from `README.md`. Commit "Let people remove an app".

### Task 7: Ready for a public address

**Files:** modify `apps/core/src/auth/{routes,sessions}.ts`, `oauth/tokens.ts`, `http/security.ts`, `db/control.ts`, `packages/client/README.md`; create `docs/adr/0024-a-lost-renewal-may-be-repeated.md`.

- **Limit per name** (open point 2): 100 a minute; per address it stays 10.
- **Closed tab** (open point 4, ADR 0024, changes "reuse ends the session" in section 8): a used refresh token presented again within **60 seconds** gets a new successor, provided the first successor has not been used. The first successor is then void. In every other case reuse ends the grant as before. Control schema step 2: `refresh_tokens.replaced_by BLOB`.
- **HSTS** (open point 7): `Strict-Transport-Security: max-age=15552000` on every answer, only if the public address is `https`. No `includeSubDomains`: other services may live beside Hestia.
- **Cookie:** `__Host-hestia_session` on `https`, `hestia_session` on `http://localhost`.

- [ ] **Step 1: Failing tests:**

```ts
test('a lost answer: the old token works again within 60 seconds', …)
test('after 61 seconds it ends the grant', …)
test('once the first successor was used, the old token ends the grant', …)
test('the void first successor ends the grant when it turns up', …)
test('eleven attempts on one name from two addresses are allowed, the 101st is not', …)
test('HSTS and __Host- on https, neither on http', …)
```

- [ ] **Step 2: Run, implement, run.** Used tokens and expired codes older than a day are deleted when a new token is made.
- [ ] **Step 3:** `pnpm check` is green. Commit "Get sign-in ready for a public address".

### Task 8: The library for other repositories, tried with two devices

**Files:** create `packages/client/src/devices.test.ts`, `packages/client/build.ts`; modify `packages/client/package.json`, `packages/client/README.md`, `ci.yml`.

- `pnpm --filter hestia-client pack` makes `hestia-client-<version>.tgz`: ES module and types, with `hestia-protocol` inside, other dependencies declared. No npm publication: that is a decision of its own.
- [ ] **Step 1: Failing test `devices.test.ts`,** which is also the example for app developers: two clients with stores of their own, one account. (a) A writes, B hears it and fetches it; (b) both edit offline, the second gets the conflict; (c) A deletes, B sees the marker; (d) C joins later and ends in the same state as A and B; (e) 200 seeded runs of random writes, lost answers and restarts: all devices end equal, no feed skips a change. The seed is printed on failure.
- [ ] **Step 2:** Build and pack. CI installs the file into an empty Vite project and type-checks a call of every method.
- [ ] **Step 3:** The SDK's README gets "Syncing several devices": cursor, epoch, repeated writes (ADR 0023), and the three rules for efficient writing from the table above. Commit "Pack the client library for other repositories".

### Task 9: Run behind an existing Traefik, first pre-release

**Files:** create `compose.traefik.yaml`; modify `README.md`, `.env.example`, `CHANGELOG.md`, `tools/compose-check.sh`.

Kumbukumbu's `compose.traefik.yaml` is the model for the labels. Ours joins a Traefik that already runs, and leaves Caddy out:

- `core` from `ghcr.io/scai-ngo/hestia-core:${HESTIA_TAG:-prerelease}` with `pull_policy: always`, no port of its own, labels for `Host(…)`, entry point `websecure`.
- `.env`: `HESTIA_HOST`, `HESTIA_TRAEFIK_NETWORK` (default `traefik`), `HESTIA_TRAEFIK_CERTRESOLVER` (default `letsencrypt`). `HESTIA_PUBLIC_URL` follows from `HESTIA_HOST`; `HESTIA_HTTPS_ONLY` and `HESTIA_BEHIND_PROXY` are `true`.
- One file on its own, not an overlay, so that Komodo needs nothing else.

- [ ] **Step 1:** Extend `compose-check.sh` with a throwaway Traefik on `https` with its own certificate: pages, a sign-in, a 5 MiB part, the live signal within 2 seconds, no request in the log. It fails: the file is missing.
- [ ] **Step 2:** Write the file and the README section "Behind a Traefik you already have", with the note that every container on that network can reach Hestia directly and choose its own `X-Forwarded-For`.
- [ ] **Step 3:** The README's status box: what works, no backup, not audited, made-up data only. Changelog for 0.1.0.
- [ ] **Step 4:** Commit "Run behind an existing Traefik". Then stop: the variable, the tag and the deployment are Chris's.

**What Chris does then:** set the repository variable `PUBLISH_IMAGES` to `true`, tag the merge commit (`git tag -a v0.1.0-pre.1 -m "Hestia 0.1.0-pre.1"`, `git push origin v0.1.0-pre.1`), and create the stack. The repository is private, so its image will be too: the server needs a login for `ghcr.io` that may read packages.

## Order

Tasks 1 to 3 and 5 to 7 build on the skeleton only; 2 needs 1, 4 needs 3, 6 needs 2, 8 needs all before it, 9 comes last. Files (3, 4) are built after 1, 2, 5, 6 and 7, since they are what goes first if the day gets short: sync itself does not need them.

**Not tested by this plan:** Safari and real phones, a small server under load, Chris's own Traefik and Komodo before the first deployment, and upgrading a server with data.
