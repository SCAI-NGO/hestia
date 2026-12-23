# Walking Skeleton Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** approved by Chris on 22 December 2026, all ten tasks built, pull requests 2 to 12; what remains is his own check at the end of this file.

**Goal:** On a fresh machine, `docker compose up` starts Hestia; one person creates the account, connects an example app from another origin, and one encrypted record goes there and back.

**Architecture:** One Bun process (`hestia-core`) behind Caddy serves the API and Hestia's own pages. A control database and one database per organisation hold the full v1 data model. The example app runs on another origin, encrypts by itself (appendix A) and talks to Hestia only through `hestia-client`.

**Tech Stack:** Bun 1.4.5, TypeScript 7, Hono 5, `bun:sqlite`, `@serenity-kit/opaque` 1.1.0, `jose` 6, `oauth4webapi` 3 (client), Valibot 1, React 19, Tailwind 4, Vite 8, Playwright, Caddy 2.

**Spec:** [`docs/hestia-v1-design.md`](../../hestia-v1-design.md), section 14 step 1, sections 3 to 8, 12 and appendix A. Decisions: [`docs/adr/`](../../adr/README.md).

## For Chris: please read before approving

**Four places where the design leaves a gap or contradicts itself.** Only the first touches this step; my proposal for it is built into the plan.

1. **CORS before approval (section 8).** "CORS headers are sent only to approved origins", yet an app must find Hestia and register *before* anyone can approve it. Proposal: discovery (`/.well-known/…`) and registration answer every origin, without credentials, and reveal nothing about accounts. Everything else stays strict.
2. **Edits can be lost after a restore (section 5.2).** A device that has seen revision 5 must never apply revision 4. But after a restore to revision 3, another device may honestly have written a new revision 4. The rule would overwrite that edit without a word. Proposal: when the epoch has changed, the app keeps such a record as a conflict copy. This concerns the documentation and the sync core, not this step.
3. **Expired deletion markers weaken "deletions cannot be invented" (sections 5.3 and 11).** The server can claim that its markers have expired and leave records out; old devices then treat them as deleted. They go to local trash, so nothing is destroyed. Proposal: say so in the threat model.
4. **Key envelopes have no endpoint (sections 5 and 7.2).** The table is created now. Proposal for step 2: `GET`, `PUT` and `DELETE /envelopes/{label}`.

**Choices I made that you may want to know about**

- The SDK keeps the refresh token in the browser's IndexedDB. Cookies are not an option, since browsers block them between origins. Code injected into the app could read it; it gives access to ciphertext only.
- Appendix A does not fix a byte layout. Task 8 proposes one, assembled from HKDF, HMAC and AES-GCM. It needs review before anyone relies on it.
- The example app keeps its key only in its browser. Clearing the browser's data loses it, and the app says so.

**Deliberately not in this step:** the live signal, the change feed, idempotency keys, `mode: each`, marker expiry, quotas, blobs, proxy, export, backup, device list, white-label beyond the name, themes to choose from.

## Global Constraints

- Synthetic data only. No real user data before the audit.
- Server parts AGPL-3.0-only; `packages/` and `examples/` Apache-2.0; SPDX header in every source file.
- Only code from Chatsundere's `packages/crypto`, from commit `0fab153` on, may enter `packages/` or `examples/`, with its source named in the file.
- No storage encryption, merging or device setup in server or SDK.
- `/api/v1` is the base path. Limits: 100 items, 4 MiB per batch, 2 MiB per record.
- Access tokens live 10 minutes and carry audience, organisation, user, space, domain and scopes. Refresh tokens rotate; reuse ends the session.
- A registration that nobody approves expires after 15 minutes.
- Durable commits: `synchronous=FULL`.
- Space and domain come from the token, never from the request.
- No visible text hard-codes "Hestia": pages take the name from `HESTIA_BRAND_NAME` (default `Hestia`).
- Colours only through Kumbukumbu's tokens; IBM Plex Sans and Mono.
- Never log bodies, tokens, passwords, codes or query strings.
- British English everywhere. README and CHANGELOG change with the task that makes them untrue.

## Review Focus

1. Two tabs of the app refresh their token at the same moment: both stay signed in (Task 7).
2. The person reloads the page they came back to after approving, or presses Back: they stay signed in and see no error (Task 7).
3. A second browser saves the same record first: the app says so and overwrites nothing (Tasks 6 and 8).
4. The person types their username with capitals or a trailing space at sign-in: it works (Task 2).
5. Hestia restarts between two visits: the account, the session and the app's connection still work (Tasks 2 and 10).

## File Structure

```
apps/core/src/
  config.ts            environment -> Config
  main.ts, app.ts      start; put the routes together
  db/                  migrate.ts, control.ts, tenant.ts, pool.ts
  auth/                setup-token.ts, opaque.ts, sessions.ts, routes.ts
  oauth/               keys.ts, clients.ts, codes.ts, tokens.ts, routes.ts
  records/             store.ts, routes.ts
  http/                bearer.ts, cors.ts, limiter.ts, security.ts, errors.ts
apps/core/web/         Hestia's pages: set up, sign in, approve an app
packages/protocol/src/ wire.ts: schemas and types both sides use
packages/client/src/   client.ts, oauth.ts, store.ts, records.ts
examples/notes/src/    vault.ts (appendix A), main.tsx
e2e/                   Playwright against the running stack
compose.yaml, Caddyfile
```

---

### Task 1: Configuration, data folder and databases

**Files:**
- Create: `apps/core/src/config.ts`, `apps/core/src/db/{migrate,control,tenant,pool}.ts`
- Test: a `*.test.ts` beside each

**Interfaces:**
- Produces:
  - `loadConfig(env: Record<string, string | undefined>): Config` with `{ dataDir: string; publicUrl: URL; port: number; brandName: string; behindProxy: boolean; version: string }`
  - `migrate(db: Database, steps: readonly string[]): void`, using `PRAGMA user_version`
  - `openControl(dataDir: string): Database`
  - `class TenantPool { constructor(dataDir: string, limit?: number); use<T>(orgId: string, run: (db: Database) => T): T; close(): void }`
  - `newId(): string`, a random 128-bit ID in base64url (22 characters)

**Tables** (all `STRICT`, times in Unix seconds):

| Control | Columns |
|---|---|
| `settings` | `key` PK, `value` BLOB |
| `organisations` | `id` PK, `name`, `status`, `created_at` |
| `users` | `id` PK, `org_id`, `username` UNIQUE, `opaque_record`, `role` (`member`, `admin`), `status`, `created_at` |
| `spaces` | `id` PK, `org_id`, `owner_user_id` |
| `sessions` | `token_hash` PK, `user_id`, `created_at`, `expires_at` |
| `clients` | `id` PK, `name`, `domain`, `origin`, `redirect_uri`, `scopes`, `created_at`, `approved_at` NULL |
| `grants` | `id` PK, `client_id`, `user_id`, `space_id`, `domain`, `scopes`, `created_at`, `revoked_at` NULL |
| `codes` | `hash` PK, `grant_id`, `challenge`, `redirect_uri`, `expires_at` |
| `refresh_tokens` | `hash` PK, `grant_id`, `created_at`, `used_at` NULL |
| `audit_log` | `id` PK, `at`, `org_id`, `actor_user_id` NULL, `event` |

| Organisation | Columns |
|---|---|
| `meta` | one row: `epoch` |
| `sequences` | `space`, `domain`, `last`; PK (`space`, `domain`) |
| `records` | `space`, `domain`, `collection` BLOB, `id` BLOB, `rev`, `seq`, `deleted`, `envelope`, `body` BLOB, `received_day` NULL; PK (`space`, `domain`, `collection`, `id`); index (`space`, `domain`, `seq`) |
| `envelopes` | `space`, `domain`, `label`, `body` BLOB, `expires_at` NULL; PK (`space`, `domain`, `label`) |
| `blobs` | `space`, `domain`, `id` BLOB, `size`, `sha256` BLOB; PK (`space`, `domain`, `id`) |
| `usage` | `space`, `domain`, `bytes`, `records`; PK (`space`, `domain`) |

- [ ] **Step 1: Write the failing tests**

```ts
test('needs a public URL', () => expect(() => loadConfig({})).toThrow('HESTIA_PUBLIC_URL'));
test('refuses http for anything but localhost', () =>
  expect(() => loadConfig({ HESTIA_PUBLIC_URL: 'http://hestia.example' })).toThrow('https'));
test('refuses a public URL with a path', () =>
  expect(() => loadConfig({ HESTIA_PUBLIC_URL: 'https://hestia.example/x' })).toThrow('path'));

test('runs each step once, in order', () => {
  const steps = ['CREATE TABLE a (x INTEGER) STRICT', 'INSERT INTO a VALUES (1)'];
  migrate(db, steps); migrate(db, steps);
  expect(db.query('SELECT count(*) AS n FROM a').get()).toEqual({ n: 1 });
});
test('a failing step changes nothing', () => {
  expect(() => migrate(db, ['CREATE TABLE b (x INTEGER) STRICT', 'nonsense'])).toThrow();
  expect(db.query("SELECT name FROM sqlite_master WHERE name = 'b'").get()).toBeNull();
});
test('refuses a database from a newer version', () => {
  db.run('PRAGMA user_version = 99');
  expect(() => migrate(db, [])).toThrow('newer');
});

test('commits are durable', () =>
  pool.use('o1', (db) => expect(db.query('PRAGMA synchronous').get()).toEqual({ synchronous: 2 })));
test('organisations have files of their own', () => { /* use 'o1' and 'o2' */
  expect(existsSync(`${dir}/orgs/o1/data.sqlite`)).toBe(true);
  expect(existsSync(`${dir}/orgs/o2/data.sqlite`)).toBe(true);
});
test('closes the longest unused database over the limit, and opens it again', () => { /* limit 2, use o1 o2 o3 o1 */
  expect(pool.openCount).toBe(2);
});
test('an ID that is no ID never becomes a path', () =>
  expect(() => pool.use('../control', () => 1)).toThrow());
```

Port from Chatsundere `apps/sync-service/tests/db.test.ts`: one epoch per database, a 2 MiB body unchanged, no timestamp on records (here: `received_day` is the only time column).

- [ ] **Step 2: Run them.** `pnpm --filter hestia-core test` fails: modules not found.
- [ ] **Step 3: Implement.** All steps of one `migrate` call run in one transaction. WAL mode, `foreign_keys=ON`. Organisation IDs must match `/^[\w-]{1,64}$/`. The pool's default limit is 50. The data folder is created with mode 0700.
- [ ] **Step 4: Run them.** All pass; `pnpm check` is green.
- [ ] **Step 5: Commit** "Add the configuration and both databases".

---

### Task 2: Claim the server, create the account, sign in

**Files:**
- Create: `apps/core/src/auth/{setup-token,opaque,sessions,routes}.ts`, `apps/core/src/http/{limiter,security,errors}.ts`, `packages/protocol/src/wire.ts`
- Modify: `apps/core/src/{app,main}.ts`
- Test: `apps/core/src/auth/*.test.ts`, `apps/core/src/http/*.test.ts`

**Interfaces:**
- Consumes: `openControl`, `newId`, `Config`
- Produces:
  - `createApp(deps: { config: Config; control: Database; tenants: TenantPool; now?: () => number }): Hono` replaces the skeleton's `createApp`; `/healthz` keeps its answer
  - `issueSetupToken(control): string | null`: null once an account exists
  - `readSession(control, request): { userId: string; orgId: string; spaceId: string } | null`
  - `normaliseUsername(raw: string): string`
  - `allow(key: string, perMinute: number): boolean` in `limiter.ts`
  - Errors everywhere: `{ "error": { "code": string, "message": string } }`

| Endpoint | Body | Answer |
|---|---|---|
| `GET /auth/state` | – | `{ needsSetup, signedIn, username?, brand: { name } }` |
| `POST /auth/setup/start` | `setupToken, username, registrationRequest` | `{ flowId, registrationResponse }` |
| `POST /auth/setup/finish` | `flowId, registrationRecord` | 204; signed in |
| `POST /auth/login/start` | `username, startLoginRequest` | `{ flowId, loginResponse }` |
| `POST /auth/login/finish` | `flowId, finishLoginRequest` | 204; signed in |
| `POST /auth/logout` | – | 204 |

- [ ] **Step 1: Write the failing tests**, with OPAQUE's real client library on the other side:

```ts
test('the setup token is needed, and wrong ones are refused', …)          // 403 setup_token_wrong
test('an account can be created once', …)                                  // second start: 409 already_set_up
test('of two people finishing at once, one gets the account', …)           // Promise.all: one 204, one 409
test('creating the account creates organisation, space and user', …)       // one row each, role 'admin'
test('the right password signs in', …)                                     // 204 and a cookie
test('a wrong password does not', …)                                       // 401 login_failed
test.each(['Chris', ' chris ', 'CHRIS'])('%p signs in as chris', …)
test.each(['', 'a b', 'x'.repeat(65)])('refuses the username %p', …)       // 400 bad_username
test('a flow works once', …)                                               // 410 on replay
test('a flow ends after 60 seconds', …)                                    // 410 with the clock moved
test('a restart keeps the account and the session', …)                     // new app on the same folder
test('the setup token is stored only as a hash', …)                        // not found in control.sqlite
test('a request from another origin cannot change anything', …)            // Origin differs: 403
test('the eleventh sign-in in a minute waits', …)                          // 429 with Retry-After
```

Port `login-enumeration.test.ts` and `login-opaque.test.ts` (unknown and known usernames get answers of the same shape; an unknown one gets the same decoy identity each time; one of two concurrent finishes wins). Their wrapped-key cases do not apply: no key depends on the login (ADR 0006). Of `opaque/server-setup.test.ts` the point remains: the setup is never regenerated while an account exists.

- [ ] **Step 2: Run them.** They fail: routes answer 404.
- [ ] **Step 3: Implement.**
  - OPAQUE's `userIdentifier` is the user's ID, chosen at `setup/start`. For an unknown username it is HMAC-SHA-256 of the username with a stored random key, with `registrationRecord: null`. Do not pass `identifiers`.
  - `settings` holds the OPAQUE server setup, the decoy key and the setup token's SHA-256.
  - The token is 128 random bits, base64url, printed once at start as `Setup token: …`. A restart before setup prints a new one, and the old one stops working.
  - Usernames: NFKC, trimmed, lower case, 1 to 64 of letters, digits, `.`, `_`, `-`.
  - Session: 256 random bits in the cookie `hestia_session`, stored hashed; `HttpOnly; SameSite=Lax; Path=/`, `Secure` unless the public URL is http; 30 days.
  - Flows live in memory. Limits: 10 a minute each per client address and per username. The address is the last value of `X-Forwarded-For` if `behindProxy`, else the socket's.
  - `security.ts` sets `Content-Security-Policy: default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`, `Referrer-Policy: no-referrer` and `X-Content-Type-Options: nosniff`, and refuses changes under `/auth` and `/oauth/approve` whose `Origin` is not the public URL's.
- [ ] **Step 4: Run them.** All pass.
- [ ] **Step 5: Commit** "Let one person claim the server and sign in".

---

### Task 3: Hestia's pages for setup and sign-in

**Files:**
- Create: `apps/core/web/` (own `package.json` named `hestia-web`, `index.html`, `src/{main,Setup,SignIn,Home}.tsx`, `src/{api,opaque}.ts`, `src/index.css`)
- Modify: `apps/core/src/app.ts` (serve the built pages), `pnpm-workspace.yaml` (add `apps/core/web`), `package.json` (`build`), `.github/workflows/ci.yml` (`pnpm build`)
- Test: `apps/core/web/src/*.test.tsx` (Vitest, Testing Library)

**Interfaces:**
- Consumes: Task 2's endpoints
- Produces: `<Page title children>`, `<Field>`, `<Button>` in `src/components.tsx`; after signing in the page goes to `next` if that is a path of Hestia's own starting with `/oauth/authorize?`, else to `/`

- [ ] **Step 1: Write the failing tests**

```ts
test('a new server asks for the setup token, a username and a password twice', …)
test('two different passwords are pointed out before anything is sent', …)
test('a password under 12 characters is refused with a reason', …)
test('a wrong password says "Username or password is wrong." and keeps the username', …)
test('the name on the page comes from the server', …)            // brand.name 'Synthetic Brand'
test('next leads only to our own approval page', …)              // 'https://evil.example', '//evil.example', '/other' lead to '/'
```

- [ ] **Step 2: Run them.** `pnpm --filter hestia-web test` fails.
- [ ] **Step 3: Implement.** `index.css` takes the tokens of Kumbukumbu's `kumbu` scheme (`web/src/index.css`, `:root`) under the same names. The page explains at setup, word for word: "This password signs you in. It does not unlock your apps' data: each app keeps its own key." Works from 360 px width, by keyboard, with labels on every field.
- [ ] **Step 4: Run them**, then `pnpm build`, start the core and look at both pages in Chromium at 380 and 1280 px. The browser console shows no policy errors.
- [ ] **Step 5: Commit** "Add the pages to set up and sign in".

---

### Task 4: OAuth: register, approve, exchange, refresh

**Files:**
- Create: `apps/core/src/oauth/{keys,clients,codes,tokens,routes}.ts`, `apps/core/src/http/{bearer,cors}.ts`
- Modify: `apps/core/src/app.ts`, `packages/protocol/src/wire.ts`
- Test: `apps/core/src/oauth/*.test.ts`, `apps/core/src/http/{bearer,cors}.test.ts`

**Interfaces:**
- Consumes: `readSession`, `allow`
- Produces:
  - `requireBearer(scope: Scope): MiddlewareHandler`, setting `c.var.access: { orgId; userId; spaceId; domain; grantId }`
  - `type Scope = 'records' | 'blobs' | 'proxy' | 'link'` in `wire.ts`

| Endpoint | Purpose |
|---|---|
| `GET /.well-known/hestia` | `{ service: 'hestia', version, mode: 'easy', api: '/api/v1', limits: { batchItems: 100, batchBytes: 4194304, recordBytes: 2097152 }, features: ['records'] }` |
| `GET /.well-known/oauth-authorization-server` | Metadata (RFC 8414) |
| `GET /oauth/jwks` | Public signing key |
| `POST /oauth/register` | RFC 7591, with the extra field `app_domain` |
| `GET /oauth/authorize` | The approval page (Task 5) |
| `GET /oauth/request` | What the page shows, for the signed-in person: `{ appName, origin, domain, scopes, otherOrigins: string[] }` |
| `POST /oauth/approve` | `{ approve: boolean, …the request }` gives `{ redirect }` |
| `POST /oauth/token` | `authorization_code` and `refresh_token` |

- [ ] **Step 1: Write the failing tests**

```ts
test('the whole way: register, approve, exchange, use', …)
test('a registration has no rights and is gone after 15 minutes', …)
test('refuses a redirect address of another origin than the caller', …)     // Origin header against redirect_uris[0]
test.each(['http://app.example/', 'https://a.example/#x', 'javascript:1'])('refuses the redirect address %p', …)
test.each(['notes', 'net..x', 'NET.Example', 'a.b/../c'])('refuses the app domain %p', …)
test('unknown client or redirect address: an error page, never a redirect', …)
test('a declined request returns access_denied and the state', …)
test('the answer carries the issuer', …)                                    // iss, RFC 9207
test('no exchange without the right verifier', …)                           // invalid_grant
test('only S256 is accepted', …)
test('a code works once, for 60 seconds; a second use ends the grant', …)
test('an access token names audience, organisation, user, space, domain and scopes, and lasts 600 s', …)
test('a token for another audience is refused', …)                          // aud hestia-proxy: 401
test('a token without the scope is refused', …)                             // 403 insufficient_scope
test('an ended grant is refused at once', …)                                // 401, although the token has not expired
test('a second origin for a domain is named as such', …)                    // otherOrigins lists the first
test('CORS: discovery and registration for all; tokens and API only for approved origins', …)
test('CORS never allows credentials', …)
test('the signing key survives a restart', …)
test('codes and refresh tokens are stored only as hashes', …)
```

Port `integration/jwt.test.ts` (rotation, reuse ends the family, unknown token, **never two successors when one token is used twice at once**), `bearer-revocation.test.ts` and the audience cases of `sync-service/tests/verify-token.test.ts`.

- [ ] **Step 2: Run them.** They fail.
- [ ] **Step 3: Implement.**
  - ES256 through WebCrypto and `jose`, key kept as JWK in `settings`. Not Ed25519: its format is what broke with a Bun update in Chatsundere.
  - Claims: `iss` (public URL), `aud` (`hestia-core`), `sub`, `org`, `space`, `domain`, `scope`, `client_id`, `grant`, `iat`, `exp`.
  - App domain: `/^[a-z0-9-]+(\.[a-z0-9-]+)+$/`, at most 100 characters. Redirect: https, or http on `localhost` and `127.0.0.1`. App name: 1 to 60 characters, no control characters.
  - Codes and refresh tokens: 256 random bits. Rotation is one transaction. Approving marks the client approved and writes `app.approved` to the audit log.
  - 10 registrations a minute per address; expired ones are removed at each registration.
- [ ] **Step 4: Run them.** All pass.
- [ ] **Step 5: Commit** "Let apps connect through OAuth".

---

### Task 5: The approval page

**Files:**
- Create: `apps/core/web/src/Approve.tsx`
- Modify: `apps/core/web/src/main.tsx`
- Test: `apps/core/web/src/Approve.test.tsx`

**Interfaces:** Consumes `GET /oauth/request`, `POST /oauth/approve`, `<Page>`, `<Button>`.

- [ ] **Step 1: Write the failing tests**

```ts
test('shows the exact origin first, then the domain and what the app may do', …)
test('says that the name is the app\'s own claim', …)     // 'The app calls itself "Notes". Nobody has checked this name.'
test('warns when another address already uses the domain', …)
  // 'http://localhost:5174 will be able to read and change everything http://localhost:5173 has stored.'
test('a name that looks like markup is shown as text', …) // '<b>x</b>'
test('signed out: sign in first, then back here', …)
test('Decline is as easy to reach as Allow', …)           // two buttons, neither focused at the start
test('an expired registration says what to do', …)        // 'This request has expired. Go back to the app and connect again.'
```

- [ ] **Step 2: Run them.** They fail.
- [ ] **Step 3: Implement.** Scope texts: `records` "Store and read its data here. This server can't read the content if the app encrypts it." Other scopes are refused in this version.
- [ ] **Step 4: Run them**, and look at the page at 380 and 1280 px.
- [ ] **Step 5: Commit** "Ask before an app gets access".

---

### Task 6: Records

**Files:**
- Create: `apps/core/src/records/{store,routes}.ts`
- Modify: `apps/core/src/app.ts`, `packages/protocol/src/wire.ts`
- Test: `apps/core/src/records/{store,routes}.test.ts`

**Interfaces:**
- Consumes: `requireBearer('records')`, `TenantPool`
- Produces, in `wire.ts` (binary values are base64url):

```ts
interface WriteItem { collection: string; id: string; base: number; rev: number; deleted: boolean; envelope: number; body: string }
interface StoredRecord { collection: string; id: string; rev: number; seq: number; deleted: boolean; envelope: number; body: string }
type WriteResult = { status: 'ok'; seq: number } | { status: 'conflict'; current: StoredRecord | null } | { status: 'not_written' };
interface BatchResponse { epoch: string; results: WriteResult[] }        // 200 if all ok, else 409
interface GetRequest { records: { collection: string; id: string }[] }
interface GetResponse { epoch: string; records: (StoredRecord | null)[] } // in the order asked
```

  `POST /api/v1/records/batch` takes `{ items: WriteItem[] }`, `POST /api/v1/records/get` takes `GetRequest`.

- [ ] **Step 1: Write the failing tests**

```ts
test('a new record needs base 0', …)                       // base 1 on an absent record: conflict, current null
test('an update needs the current revision as its base and a higher rev', …) // rev 6 on base 3 is fine: gaps are allowed
test('rev not above base is refused', …)                   // 400 bad_revision
test('one conflict and nothing of the batch is written', …) // results: not_written, conflict; seq unchanged
test('a conflict returns the current record', …)
test('a deletion is a write: it needs base and rev, and keeps its marker', …) // body kept, received_day set, no other time
test('a deleted record can be written again on top of its marker', …)
test('seq has no gaps within a space and domain, and starts at 1 in each', …)
test('the same record twice in one batch is refused', …)   // 400 duplicate_record
test('space, domain and organisation in the body are refused', …) // 400 unknown field
test('another domain of the same person sees nothing', …)  // get: null; write with base 0: ok, separate
test('another organisation sees nothing', …)
test('101 items, 2 MiB + 1 byte, 4 MiB + 1 byte are refused', …) // 400, 413, 413
test('collection and ID are 16 bytes', …)
test('content never reaches the log', …)                   // marker string in the body, captured console output
```

Port `sync-service/tests/store.test.ts` and `push.test.ts`, each case either passing or replaced with its reason in a comment:

| Chatsundere | Here | Reason |
|---|---|---|
| A base above 0 on an absent record inserts it | Conflict | Section 5.1: base is 0 for a record the server does not have |
| A delete wins with a stale base | Conflict | A deletion is a write with a revision of its own (ADR 0005) |
| A deleted record stays deleted | May be written again with the right base | Same |
| Each item judged alone | All or nothing | Section 5.1, `mode: all`; `each` comes in step 2 |
| Known collections only, provider repair, delete rate | Dropped | The server knows no collections |
| Quota cases | Step 2 | – |

- [ ] **Step 2: Run them.** They fail.
- [ ] **Step 3: Implement** `applyBatch(db, scope: { space: string; domain: string }, items, today: number): WriteResult[]` and `getRecords(db, scope, ids)`. One `IMMEDIATE` transaction per batch, rolled back on any conflict. The request body may have at most 6 MiB, since base64url adds a third.
- [ ] **Step 4: Run them.** All pass.
- [ ] **Step 5: Commit** "Store records with revisions and a sequence".

---

### Task 7: The client SDK, as far as the skeleton needs it

**Files:**
- Create: `packages/client/` (`package.json` named `hestia-client`, `LICENSE`, `README.md`, `src/{index,client,oauth,store,records}.ts`)
- Test: `packages/client/src/*.test.ts` against `createApp` from `hestia-core`, passed in as `fetch`

**Interfaces:**
- Consumes: the endpoints, `wire.ts`
- Produces:

```ts
createHestia(options: {
  server: string; app: { name: string; domain: string }; scopes: Scope[];
  redirectUri?: string;                       // default: this page without query and hash
  store?: TokenStore; fetch?: typeof fetch; locks?: Pick<LockManager, 'request'>;
}): Hestia

interface Hestia {
  signIn(): Promise<void>;                    // registers if needed, then leaves for Hestia
  completeSignIn(): Promise<'signed-in' | 'declined' | 'nothing-to-do'>;  // call once on every page load
  signedIn(): Promise<boolean>;
  signOut(): Promise<void>;
  records: { write(items: WriteItem[]): Promise<BatchResponse>; get(refs: GetRequest['records']): Promise<GetResponse> };
}
interface TokenStore { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<void>; delete(key: string): Promise<void> }
class HestiaError extends Error { code: 'signed_out' | 'unreachable' | 'refused' | 'too_large'; status?: number }
```

- [ ] **Step 1: Write the failing tests**

```ts
test('signs in, writes and reads', …)
test('a conflict is an answer, not an exception', …)
test('completeSignIn removes code and state from the address', …)           // history.replaceState
test('a second completeSignIn on the same address does nothing', …)         // reload and Back: 'nothing-to-do', still signed in
test('an answer with the wrong state or issuer is refused', …)
test('an expired access token is renewed without the app noticing', …)
test('two clients on one store renew at once: one refresh, both work', …)   // two tabs, sharing store and locks
test('an ended session gives signed_out and forgets the tokens', …)
test('no server gives unreachable and keeps the tokens', …)
test('an expired registration is replaced by a new one', …)
test('tokens never appear in an error message', …)
```

- [ ] **Step 2: Run them.** They fail.
- [ ] **Step 3: Implement** with `oauth4webapi` for PKCE, state, issuer and token requests. Default store: IndexedDB, database `hestia-client`. A renewal runs inside `navigator.locks.request('hestia-refresh:' + server + '/' + domain)` and reads the store again once it has the lock. `hestia-core` is a development dependency only; `pnpm licences` must stay green.
- [ ] **Step 4: Run them.** All pass.
- [ ] **Step 5: Commit** "Add the client SDK: sign-in and records".

---

### Task 8: The example app, with appendix A

**Files:**
- Create: `examples/notes/` (`package.json`, `LICENSE`, `README.md`, `index.html`, `src/{main.tsx,vault.ts,padding.ts,index.css}`, `test-vectors.json`)
- Modify: `pnpm-workspace.yaml` (add `examples/*`)
- Test: `examples/notes/src/{vault,padding}.test.ts`

**Interfaces:**
- Consumes: `hestia-client`
- Produces: `createVault(): { id: Uint8Array; key: Uint8Array }` and `openVault(v)` with `ref(collection, key): Promise<{ collection: Uint8Array; id: Uint8Array }>`, `seal(collection, key, rev, value: unknown): Promise<Uint8Array>`, `open(collection, key, rev, body): Promise<unknown>`

**Byte layout, version 1** (a proposal that needs review):

| Part | Definition |
|---|---|
| Vault | 16 random bytes ID, 32 random bytes key |
| Derived keys | HKDF-SHA-256, salt = vault ID, info = `hestia-ref-v1/ids` or `hestia-ref-v1/collection/` + collection name |
| Collection ID | First 16 bytes of HMAC-SHA-256(ids key, `0x01` ‖ name) |
| Record ID | First 16 bytes of HMAC-SHA-256(ids key, `0x02` ‖ collection ID ‖ key) |
| Bound data | `hestia-ref-v1` ‖ vault ID ‖ collection ID ‖ record ID ‖ `rev` as 8 bytes, big-endian |
| Body | 12 random bytes nonce ‖ AES-256-GCM(collection key, padded JSON) |
| Padding | Chatsundere's `sync-envelope/padding.ts`, always on |

- [ ] **Step 1: Write the failing tests**

```ts
test('what is sealed can be opened', …)
test.each(['collection', 'key', 'rev', 'vault'])('a body does not open under another %s', …)
test('one changed byte and it does not open', …)
test('IDs are stable, and hide the names', …)
test('sealing twice gives different bytes', …)
test('a one-character and a 900-character note have the same length', …)
test('over 1 MiB is refused with a reason', …)     // appendix A: larger ones become blobs, which come in step 2
test('the published vectors hold', …)              // test-vectors.json, with fixed nonces
```

Port `packages/crypto/tests/sync-envelope/{blind-index,padding,seal}.test.ts` from `0fab153`, without the cases about Chatsundere's collections and nested bytes.

- [ ] **Step 2: Run them.** They fail.
- [ ] **Step 3: Implement** the vault, then one page: a server address (default `http://localhost:8080`), Connect, one text field, Save, Load, Disconnect. It keeps vault, last revision seen and address in IndexedDB. On a conflict it shows both texts and asks which to keep. A record older than the revision last seen is not applied and is reported. It says: "This example keeps its key only in this browser. Clear the browser's data and your note is lost."
- [ ] **Step 4: Run them.** All pass.
- [ ] **Step 5: Commit** "Add an example app that encrypts one note".

---

### Task 9: Compose, Caddy and the README's way in

**Files:**
- Create: `compose.yaml`, `Caddyfile`, `.env.example`
- Modify: `apps/core/Dockerfile` (build the pages), `.dockerignore`, `.github/workflows/docker.yml` (start through Compose), `.github/dependabot.yml` (`docker-compose`), `README.md`, `CHANGELOG.md`

- [ ] **Step 1: Write the check that fails:** `tools/compose-check.sh` starts the stack in a project of its own on free ports, waits for `/healthz` through Caddy, finds exactly one `Setup token:` line, restarts, and finds the data still there. Run it: it fails, there is no `compose.yaml`.
- [ ] **Step 2: Implement.** One setting is needed: `HESTIA_PUBLIC_URL` (default `http://localhost:8080`), also Caddy's site address, so an https address gets its certificate by itself. Core is not published to the host, runs as an ordinary user with a read-only file system and `cap_drop: ALL`, and keeps its data in the volume `hestia-data`. Caddy does not log requests.
- [ ] **Step 3: Run it.** It passes locally and in CI.
- [ ] **Step 4: README.** From `git clone` to the first note, for a local try and for a server with a domain. Follow it on a clean checkout, word for word.
- [ ] **Step 5: Commit** "Start everything with one command".

---

### Task 10: The whole way, in three browsers

**Files:**
- Create: `e2e/{package.json,playwright.config.ts,walk.spec.ts,stack.ts}`
- Modify: `.github/workflows/ci.yml` (job `e2e`), `package.json`, `CLAUDE.md`

**Interfaces:** Consumes everything. `stack.ts` starts the core on a fresh folder and the built example on two other ports, and captures all output.

- [ ] **Step 1: Write the tests**

```ts
test('set up, connect, save, reload, load', …)             // the note comes back
test('a restart of the server in between changes nothing', …)
test('declining returns to the app, which says so', …)
test('the server never saw the note', …)                   // marker absent from every file of the data folder and from all output
test('nor the password', …)
test('a second origin on the same domain meets the warning', …)
test('an app with another domain reads nothing of the first', …)
test('a second tab saves first: the first asks which text to keep', …)
test('no page causes a content policy error', …)
```

- [ ] **Step 2: Run them** in Chromium, Firefox and WebKit: `pnpm e2e --trace off`. Fix what they find in the task that owns it, with a test there.
- [ ] **Step 3: Isolation from the route table.** In `apps/core/src/isolation.test.ts`, walk `app.routes`; every route under `/api/v1` must appear in a table of requests that are then made as another organisation and as another domain. A route missing from the table fails the test.
- [ ] **Step 4:** All green in CI. Update README, CHANGELOG and the checks in CLAUDE.md.
- [ ] **Step 5: Commit** "Walk the whole way in three browsers". Then **stop and show Chris the running skeleton** before step 2 of the design.

## Manual verification for Chris

1. Follow the README on your laptop: `docker compose up`, open `http://localhost:8080`, copy the setup token from the log, create the account. **Passes if** you never had to look anywhere but the README.
2. Open the example app, connect, read the approval page. **Passes if** it is clear to you who asks for what. Note where you hesitate.
3. Save a synthetic note, reload, load it.
4. `docker compose restart`, load it again.
5. `docker compose exec core sh -c 'grep -r "your note" /data'` finds nothing.

## How it will be built

Subagent-driven, task by task in order, each with a review, as in Kumbukumbu. Every task leaves `pnpm check` green. One pull request per task into `master`, or one for everything if Chris prefers.
