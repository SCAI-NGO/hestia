# Hestia: Project Specification

**Status:** Kick-off spec for Claude Code. Stage 1 of 2.
**Date:** 22 December 2026
**Author:** Lyra, with Chris Tidesson
**Name:** Hestia (goddess of hearth and home). Hosted products use their own brand, so visible names come from configuration.
**Precedence:** Stage A is complete. Where this document and `hestia-v1-design.md` differ, the design wins. This applies in particular to sections 7.4, 7.6 and 7.7: encryption, merging and adding devices now belong to the app.

## How to read this document

This spec starts the project. It does **not** contain the final data model. The first job is to analyse how Chatsundere stores data today, and to derive an optimised product spec from that evidence. Building starts after Chris approves the derived spec.

- **Decided** items come from Chris and are not reopened without new evidence.
- Items marked **(call)** are Lyra's proposals. Overrule them if the code or a better argument says so, and record the reason in an ADR.
- Repository language is British English.

## 1. Intent

People should be able to keep their app data at home, or on a cheap VPS, without trusting whoever runs the machine. Hestia is a small self-hosted server that stores encrypted data, handles login, and relays API calls that browsers would otherwise block.

It is a general-purpose backend: any app can use it, each within its own **app domain**. It will be published as an official SCAI project. The first requirements come from an analysis of the chat app Chatsundere. It also serves as a **pilot for Project Hecate**: what we learn about auth, persistence and proxying flows back as evidence.

## 2. Decided

1. Hestia is a small, separate project with its own repository. Hecate's gates do not apply to it.
2. Users host it themselves. SCAI also intends to offer hosted accounts to people it trusts. There is no open public sign-up. See section 13 for the consequences.
3. There are two installation modes:
   - **Easy Mode:** exactly one user. This is the main path.
   - **Pro Mode:** multi-tenant, with organisations and organisation admins.
4. It provides encrypted storage, OPAQUE login, OAuth for connecting apps, and a CORS proxy.
5. Storage is designed around **records** (chats, messages, memories, personas and so on) as well as files.
6. Chatsundere's data layer is the basis for the analysis.
7. Cryptography must be post-quantum safe where that is achievable. Section 7 states the limits.
8. The licence is AGPLv3 for server and sidecar, for the hosted commercial service too. The client SDK is Apache-2.0. There is no separate commercial licence.
9. The stack is TypeScript on bun.
10. Every app works inside its own **app domain** (section 7.9), isolated from all others.
11. A security audit takes place before release.
12. Hestia is **multi-tenant from the first version**, so that it can also be offered as a commercial service.
13. Quotas exist per organisation and per user.
14. Hestia is a content-neutral data store and independent of any client app.
15. Organisations can recover a former member's data through **key wrapping** (section 7.6).

## 3. Goals

- A technically confident friend gets Easy Mode running on a fresh VPS in under 15 minutes, using only the README.
- The server never sees plaintext content or the keys to it.
- Several devices stay in sync. Offline edits survive and conflicts never lose data silently.
- Storage performs well for real chat workloads, as measured by the analysis.
- A web app on any origin can connect after the user approves it.
- One installation can serve many organisations, strictly separated from each other.
- Any developer can build an app on Hestia without changing Hestia.
- The proxy streams model responses without noticeable buffering.

## 4. Non-goals

- Server-side search, ranking or indexing of content
- Running models, or any AI-specific logic
- Federation, sharing between users, VPN-style networking (the home link for single local services **is** in scope; see section 9.1 of the design)
- Billing, payment, self-service sign-up and single sign-on (the model must leave room for them)
- A general web file manager
- Compatibility with S3 or WebDAV in v1
- Password reset by an administrator

## 5. Anti-goals

The project has failed, even if it works, when:

- It contains logic for one particular app.
- Easy Mode and Pro Mode become two codebases.
- One organisation can see that another exists, or reach its data.
- Easy Mode users ever have to deal with organisations.
- One app can read, change or unlock another app's data.
- An operator can learn what a user's chats are about.
- The proxy can be used to reach the operator's internal network, or by strangers.
- Setup needs a Mongo, Redis or Kubernetes installation.
- We copied Chatsundere's schema because it was there, rather than because the evidence supported it.

## 6. Stage A: Analyse Chatsundere, then derive the spec

### 6.1 Rules

- The Chatsundere and Eidolon repositories are **read-only references**.
- Never use real user data. Build synthetic fixtures.
- Every finding cites a file and symbol. Mark anything unverified as unverified.
- Separate what the code **does** from what its documentation **says**.

### 6.2 Questions to answer

**Inventory**
- Which stores, indexes and record types exist, on the client and on the server?
- For each type: fields, identifiers, relationships, lifecycle, retention.
- Which data is source data, and which can be recomputed (embeddings, BM25 index, caches)?

**Access patterns**
- What is read and written when the app starts, a chat opens, a response streams, memory consolidation runs, or a search runs?
- What are typical and worst-case record sizes, counts and write rates? Measure with synthetic data for a light, normal and heavy user.

**Sync and consistency**
- How does sync work now, and how are conflicts and deletions handled?
- Which operations must be atomic across several records?
- Which types are append-only, which are edited, and which need merging?
- How does the bi-temporal fact memory rely on ordering and time?

**Security**
- What is encrypted, with which keys, and where are they derived and stored?
- Which metadata does the server see today?
- How are OPAQUE sessions, key wrapping and recovery implemented? What is worth reusing?

**Coupling and gaps**
- Which design choices exist only because of the old backend?
- What hurts today: slow paths, workarounds, known bugs, missing features?
- What does Eidolon need from storage?

### 6.3 Deliverables

| File | Content |
|---|---|
| `docs/analysis/01-data-inventory.md` | All record types and stores, with evidence |
| `docs/analysis/02-access-patterns.md` | Measured workloads for three user profiles |
| `docs/analysis/03-sync-and-crypto.md` | Current behaviour, strengths, weaknesses |
| `docs/analysis/04-requirements.md` | Each requirement with evidence, priority and owner: Hestia, client or dropped |
| `docs/specs/hestia-v1-design.md` | **The derived product spec** |
| `docs/adr/` | One ADR per significant decision |

The derived spec must define: record envelope, API, sync protocol, conflict rules, blob handling, key hierarchy, deletion semantics, quotas, limits, a threat model, and a test plan. It must state explicitly where it departs from the baseline in section 7, and why.

### 6.4 Gate 1

Stop after Stage A. Present Chris with a one-page summary: main findings, surprises, departures from this document, and open decisions. **No product code before his approval.** Throwaway spikes are allowed and are labelled as such.

## 7. Baseline architecture

This is the starting hypothesis for Stage A to confirm or correct.

```
Web app on any origin
  - holds the keys, encrypts, searches, merges
        |  HTTPS, OAuth access token
        v
+-------------------- user's own machine ---------------------+
|  Caddy: TLS                                                 |
|    |-- hestia-core:  login, OAuth, records, blobs, changes  |
|    |                 SQLite + file system                   |
|    '-- hestia-proxy: allowlisted API relay, no storage      |
+-------------------------------------------------------------+
        |
        v
   AI providers and other approved APIs
```

### 7.1 Modes

Both modes run the same code and use the same data model. Easy Mode is one automatically created organisation with one user, and the administration interface is hidden **(call)**.

- **First run:** the server prints a one-time setup token to its log. Without it, nobody can claim a fresh instance on a public address.
- **Easy Mode:** one account. Registration closes permanently once it exists.
- **Pro Mode:** organisations and users join by invitation only. Section 7.10 covers roles.
- Switching from Easy to Pro is a configuration change and needs no data migration.

### 7.2 Records

The server treats records as opaque ciphertext. It sees only:

- organisation, account, space and app domain
- opaque collection identifier and random record identifier
- revision, server sequence number, time of receipt
- ciphertext size and deletion marker

Collection names, record types, titles, relationships and application timestamps belong **inside** the encrypted payload. Payloads are padded to size buckets to reduce leakage **(call)**.

Required behaviour:

- Batch reads, and atomic batch writes
- Optimistic concurrency: a write names the revision it is based on, and a mismatch is reported rather than overwritten
- Idempotent retries
- A resumable change feed: "everything since sequence N", plus a live notification that something changed
- Clients do not write once per streamed token. They save on completion and at sensible checkpoints.

### 7.3 Blobs

Images and larger files are encrypted in chunks by the client and stored on the file system. Uploads are resumable. The server cannot see which records reference a blob, so clients delete blobs explicitly. A client-run check finds orphans **(call)**.

### 7.4 Sync and conflicts

- Clients work offline and hold a full or partial local copy.
- Merging happens on the client and gives the same result on every device.
- Correctness must not depend only on the server's revision check. Apps may also support storage without such a check.
- Unresolvable edits keep both versions and tell the user.

### 7.5 Deletion

Deleting removes the ciphertext promptly and leaves only a minimal marker, so other devices learn about it. Markers expire under a documented rule. A device that has been offline longer must resync fully and must not resurrect deleted data. The documentation must be honest about backups.

### 7.6 Keys

- The client generates a random 256-bit **domain key** for each app domain. The server never receives it in usable form. There is no account-wide master key in the hands of any app, because a single compromised app could then unlock everything **(call)**.
- Purpose-specific keys are derived from it using HKDF.
- Records and blobs use authenticated encryption with 256-bit keys: XChaCha20-Poly1305 **(call)**, or AES-256-GCM with a sound nonce strategy.
- The ciphertext is bound to its organisation, account, space, app domain, collection, record identifier and revision, so the server cannot swap records unnoticed.
- Clients remember the highest state they have seen, to detect a rollback. A brand-new device cannot detect one, and the threat model must say so.
- A new device receives the domain key by pairing with an existing device or by entering the **recovery key**.
- **Key envelopes:** a domain key is stored on the server only in wrapped form. One domain key can have several envelopes, for example for a recovery key and for an organisation. The format supports this from the first version. Adding an envelope never requires re-encrypting data.
- **Organisation recovery** is one such envelope, addressed to the organisation's public recovery key:
  - The member's client creates it. The wrapping is hybrid post-quantum, like device pairing.
  - The private recovery key never reaches the server in usable form. The organisation keeps it offline.
  - It is off by default. When it is on, every member sees this clearly before storing anything. Switching it on later needs each member's client to take part, so it cannot happen silently **(call)**.
  - Clients pin the organisation's recovery key and warn about any change. Otherwise a compromised server could substitute its own key and read everything.
  - Each use is recorded in the audit log and shown to the member while the account exists **(call)**.
- Without organisation recovery, losing all devices and the recovery key means losing the data. The setup flow says this plainly and makes the user confirm the recovery key.

### 7.7 Post-quantum position

| Part | Position |
|---|---|
| Stored data | 256-bit symmetric encryption is considered adequate against known quantum attacks |
| Device pairing | Hybrid: X25519 combined with ML-KEM-768 |
| Transport | Hybrid post-quantum TLS where browser and server support it; verify it in the deployed setup |
| OPAQUE | **Not post-quantum.** It protects login only and must never be the sole protection of a domain key |

Do not write our own primitives. Use maintained, reviewed libraries, and pin their versions.

### 7.8 Login and app access

- The user logs in on Hestia's own page with OPAQUE.
- Apps connect through OAuth 2 authorisation code flow with PKCE. Hestia is its own authorisation server.
- Every fork of a client has its own address, so apps **register themselves dynamically**. A registration stays inactive until the user approves it, and unapproved ones expire.
- The consent page shows the app's exact origin, the requested scopes and the app domain.
- Every token is bound to exactly one app domain.
- CORS access is granted only to approved origins.
- Redirect addresses match exactly. Refresh tokens rotate, and reuse revokes the session.
- Users can list and revoke devices and apps.
- OAuth grants access to ciphertext only. The domain key never travels through it.

Suggested scopes: `records`, `blobs`, `proxy`.

### 7.9 App domains

An app domain is an isolated area within a user's account. It has nothing to do with DNS.

- **Identifier:** a stable reverse-DNS style name such as `net.example.notes` **(call)**. The app requests it when registering. The name is a claim, not proof of who wrote the app, and the consent page must not suggest otherwise.
- **Isolation:** records, blobs, sequence numbers, change feed, keys, tokens and quota are separate per domain. The server enforces this on every request.
- **Several origins, one domain:** a user may connect a second origin to an existing domain, for example two copies of the same app. This needs a separate approval with a clear warning, because the new origin gains access to that domain's stored data.
- **Proxy:** permission to use the proxy, and the allowed destinations, are granted per domain.
- **User control:** list, export, revoke and delete each domain on its own.
- **No server-side app logic:** apps define their own record types inside the encrypted payload.
- Sharing data between domains is out of scope for v1.

### 7.10 Organisations, roles and quotas

**Structure:** installation → organisation → user → space → app domain → records and blobs.

- Every user belongs to exactly one organisation in v1 **(call)**.
- Data belongs to a **space**, not directly to a user. v1 has only personal spaces, one per user. Shared team spaces can then be added later without changing the storage model **(call)**.

| Role | May | May never |
|---|---|---|
| **Operator** | Create, suspend and delete organisations; set organisation quotas; see usage totals | Read content |
| **Organisation admin** | Invite, suspend and remove users; set user quotas; restrict which apps and proxy targets are allowed; see usage per user | Read content (unless organisation recovery is on, section 7.6), act as a user, see other organisations |
| **Member** | Use apps; manage own devices, app domains, export and deletion | Change quotas |

An organisation must always keep at least one admin. Administrative actions go into an audit log that contains no content and no app data.

**Isolation**

- Every request resolves its organisation from the authenticated session, never from a value supplied by the client.
- Each organisation has its own SQLite database and blob directory, next to a small control database **(call)**. This gives strong separation and makes export, restore and deletion of a tenant simple. Stage A must check this against connection limits, migrations across many databases, and backup.
- Error messages and response times must not reveal whether another organisation or user exists.

**Quotas**

- Limits apply per organisation and per user. The stricter one wins. User quotas may add up to more than the organisation quota.
- Measured: stored bytes including padding, number of records, and proxy requests and traffic. Quotas per app domain are optional.
- Checks are atomic. Parallel uploads reserve space first, so they cannot overshoot the limit together.
- At the limit, new writes fail with a clear error. **Reading, exporting and deleting always work.** Nothing is deleted automatically.
- Lowering a quota below current usage blocks new writes only.
- Users and admins see usage and get a warning before the limit.

**Leaving:** when a user is removed, app and proxy access ends at once. The account becomes export-only for a configurable grace period, after which its data is deleted **(call)**. The organisation can recover that data only if organisation recovery was switched on beforehand.

### 7.11 Proxy

The proxy necessarily sees API keys and conversations in plaintext while relaying them. On the user's own hardware that stays with them. On a VPS, the hosting company could technically access it. The README must say this.

- It runs as a separate process with no access to storage.
- It requires a valid token with the `proxy` scope.
- Destinations come from an allowlist of service templates.
- Provider keys are sent by the client with each request and are **not stored** **(call)**.
- Private, loopback, link-local and cloud metadata addresses are blocked. The check applies to the address actually connected to, so DNS tricks fail. Redirects are not followed.
- The operator can explicitly allow an internal target, such as a local Ollama server.
- Responses stream through immediately, and a client disconnect cancels the upstream request.
- Request and response bodies, authorisation headers and query strings are never logged.

### 7.12 Operations

- TypeScript on bun. React and Tailwind for the small web interface.
- SQLite plus the file system.
- Docker Compose, built from source with one command. We publish no ready-made images, in line with the source-only position **(call)**.
- Automatic HTTPS. The README covers a VPS with a domain and a home server. A web app on HTTPS cannot talk to a plain-HTTP server, so home users need a trusted certificate too.
- Documented and tested backup, restore and upgrade.
- No telemetry. Logs contain operational events only.

## 8. Approaches considered

| Approach | For | Against | Outcome |
|---|---|---|---|
| Build it as the first Hecate component | One long-term codebase | Blocked by Hecate's gates; far larger scope | Rejected: separate pilot |
| Use an existing S3 or WebDAV server | Little to build | No login for apps, no change feed, no proxy, awkward for small records | Rejected for v1 |
| Port Chatsundere's backend | Fast start | Brings along the coupling we want to leave | Rejected: reuse proven parts only |
| **Small dedicated server with opaque records** | Fits the need, stays simple, server stays blind | We own the sync protocol | **Chosen** |

## 9. Stage B: Build

The derived spec may adjust this order.

1. **Walking skeleton.** Easy Mode starts from Compose. A user registers, a test app on another origin connects, and one encrypted record makes the round trip. This proves the riskiest integration first.
2. **Storage** and **proxy**, in parallel. Most apps need both.
3. **Client library**: login, encryption, sync, pairing, recovery.
4. **Pro Mode**: invitations, roles, administration interface, organisation recovery. Organisations, spaces, quota accounting and key envelopes are part of the data model from step 1.
5. **Hardening**: security review, backup and restore, upgrade test, documentation.

**Gate 2: before any real user data,** all of these must hold:

- The security audit has no open critical or high findings.
- Conflict, deletion, recovery and restore tests pass.
- The record format is versioned and has a tested migration path.

## 10. Testing

- **Contract suite:** one storage test suite that runs against Hestia and an in-memory fake, and that app developers can use.
- **Sync simulation:** randomised, reproducible runs with several devices, offline periods, retries, reordering and crashes. All devices must converge without losing data.
- **Tenant isolation:** run every API endpoint as organisation A against identifiers from organisation B, automatically, including new endpoints.
- **Quotas:** parallel writes and uploads at the limit, aborted uploads, lowered limits, reading and deleting when full.
- **Roles:** every administrative action attempted by every role.
- **Domain isolation:** two test apps in one account; neither can read, list, change, subscribe to or infer the other's data.
- **Blindness test:** plant marker strings in the content, then search the database, blob files and logs for them. For the proxy, search logs and disk.
- **Organisation recovery:** recovery works when on, is impossible when off, and a substituted organisation key is detected.
- **Crypto:** published test vectors, tampering, record swapping, wrong keys.
- **OAuth abuse:** wrong redirect, stolen code, token reuse, unapproved origin, access to another app domain.
- **Proxy abuse:** private addresses, DNS rebinding, redirects, missing token, unlisted target.
- **Browsers:** Playwright on Chromium, Firefox and WebKit.
- **Performance:** the three user profiles from the analysis on a small VPS. Stage A sets the targets.
- **Install test:** a clean machine, following only the README.

## 11. Repository conventions

- ADRs are mandatory from the first decision.
- `README.md` stays current with every change.
- British English throughout.
- Contributions use a DCO, not a CLA. This is sufficient because each part keeps its licence: AGPLv3 for server and sidecar, Apache-2.0 for the client SDK and the protocol description, so that other apps can adopt them.

## 12. Left to the builder

- HTTP framework, SQLite access layer and migration tooling
- Exact API paths and wire format, documented in the derived spec
- Live notification transport
- Module layout, provided core and proxy stay separate
- Padding buckets, limits and marker lifetime, justified by measurements

## 13. Open for Chris

1. **Name:** answered. The software is called Hestia, hosted products get their own brand. *Hestia Control Panel* (HestiaCP) is an established open-source product for the same audience, so use a distinct repository name and logo.
2. **Images:** source builds only, or also published container images? Published images make Easy Mode easier but weaken the source-only position.

None of these blocks Stage A.

## 14. Open after v1

- Shared team spaces with group keys
- Billing, self-service sign-up, single sign-on
- A file manager and desktop sync client, as apps built on Hestia
- Encrypted off-site backup
- Alignment with Hecate's auth and persist components
- Data sharing between app domains
- S3 or WebDAV access

## 15. Kick-off prompt for Claude Code

```
Read docs/hestia-project-spec.md in full. This is a two-stage project and you
are starting Stage A only.

Reference repositories, read-only:
- Chatsundere: <path>
- Eidolon: <path>

Analyse Chatsundere's data layer as described in section 6. Produce the
deliverables in section 6.3, with file and symbol evidence for every finding.
Then derive docs/specs/hestia-v1-design.md from that evidence. Treat section 7
as a hypothesis: confirm it or correct it, and write an ADR for each departure.

Use only synthetic data. Do not write product code. Stop at Gate 1 and give me
the one-page summary with the decisions you need from me.
```
