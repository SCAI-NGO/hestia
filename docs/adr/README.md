# Architecture decision records

Each file records one decision that shapes Hestia's architecture, security model, data format or a lasting behaviour. [0001](0001-record-architecture-decisions.md) says why we keep them.

To add one: copy [`template.md`](template.md) to `NNNN-short-title.md` with the next free number, fill it in while the decision is fresh, and list it below in the same pull request. A decision that changes an earlier one is a new record: mark the earlier one `Superseded by [NNNN](…)` and leave its text as it was.

| # | Decision | Status |
|---|---|---|
| [0001](0001-record-architecture-decisions.md) | Record architecture decisions | Accepted |
| [0002](0002-sqlite-per-organisation-single-core-process.md) | One SQLite database per organisation, one core process | Accepted |
| [0003](0003-record-revision-and-server-sequence.md) | Give each record a revision of its own beside the server's sequence | Accepted |
| [0004](0004-content-neutral-server.md) | Keep the server neutral; the encryption format belongs to the app | Accepted; in part superseded by [0026](0026-the-sdk-guards-the-key.md) |
| [0005](0005-deletion-markers-expire.md) | Expire deletion markers after 180 days | Accepted |
| [0006](0006-app-keys-independent-of-login.md) | Keep app keys independent of the login | Accepted |
| [0007](0007-thin-client-separate-sync-core.md) | Keep the client SDK thin; the sync core is separate | Accepted; in part superseded by [0026](0026-the-sdk-guards-the-key.md) |
| [0008](0008-user-approved-proxy-targets.md) | Let users approve their own proxy targets | Accepted |
| [0009](0009-spaces-own-data.md) | Let spaces own the data | Accepted |
| [0010](0010-white-label-through-configuration.md) | White-label through configuration | Accepted |
| [0011](0011-hybrid-post-quantum-for-recovery-only.md) | Hybrid post-quantum wrapping for organisation recovery only | Accepted |
| [0012](0012-home-link-always-encrypted.md) | Home link: always end-to-end encrypted, one link key per app | Accepted |
| [0013](0013-access-through-sdk-discovery-by-class.md) | Access only through the SDK, services found by class | Accepted |
| [0014](0014-licences-by-folder.md) | AGPL for server and sidecar, Apache-2.0 for what apps build on | Accepted |
| [0015](0015-versions-and-branches-as-in-kumbukumbu.md) | Versions and branches as in Kumbukumbu | Accepted; in part superseded by [0060](0060-merging-a-release-sets-its-tag.md) |
| [0016](0016-interfaces-follow-kumbukumbu.md) | Interfaces follow Kumbukumbu's design | Accepted |
| [0017](0017-which-origins-may-call.md) | Let every origin find and register, only approved ones use the rest | Accepted |
| [0018](0018-how-passwords-are-normalised.md) | Normalise passwords in the client before OPAQUE | Accepted |
| [0019](0019-one-answer-holds-16-mib.md) | An answer carries at most 16 MiB of record bodies | Accepted |
| [0020](0020-local-by-default-server-by-second-file.md) | Answer this computer only, and the network through a second Compose file | Accepted |
| [0021](0021-change-feed-without-bodies.md) | Offer the change feed without bodies | Accepted |
| [0022](0022-blobs-show-their-day-and-give-parts.md) | Show the day of a blob, and give parts of it | Accepted |
| [0023](0023-no-memory-of-requests.md) | Remember no requests: a repeated write shows itself | Accepted |
| [0024](0024-a-lost-renewal-may-be-repeated.md) | Let a lost renewal be repeated for a minute | Accepted |
| [0025](0025-access-tokens-with-a-shared-secret.md) | Sign access tokens with a secret of the server, and let the grant say what they allow | Accepted |
| [0026](0026-the-sdk-guards-the-key.md) | Let the SDK encrypt and guard the key | Accepted |
| [0027](0027-one-vault-with-numbered-keys.md) | Number the keys of a vault, and change them when devices are signed out | Accepted |
| [0028](0028-snow-as-webassembly.md) | Encrypt the home link with snow, compiled to WebAssembly | Accepted |
| [0029](0029-the-relay-asks-with-the-callers-token.md) | Let the relay ask core with the caller's own token | Accepted |
| [0030](0030-metrics-on-a-port-of-their-own.md) | Answer with metrics on a port of their own, and test through the front door | Accepted |
| [0031](0031-the-pages-at-home-over-https.md) | Reach the sidecar's interface over HTTPS in the home network | Accepted |
| [0032](0032-the-sdk-keeps-the-link-keys.md) | Let the SDK keep the keys of the home link | Accepted |
| [0033](0033-ending-access-also-signs-out-of-hestia.md) | End every sign-in to Hestia when access is ended | Accepted |
| [0034](0034-unused-accesses-end-after-half-a-year.md) | End an access nobody has used for half a year | Accepted |
| [0035](0035-a-proxy-with-a-program-of-its-own.md) | Relay blocked calls in a program of its own, to approved addresses only | Accepted |
| [0036](0036-offer-the-proxy-at-home-as-well.md) | Offer the proxy at home as well | Accepted; in part superseded by [0055](0055-the-app-names-the-route-for-each-call.md) |
| [0037](0037-no-ipv6-from-home-where-the-network-is-unknown.md) | Make no calls over IPv6 at home where the home's own network is unknown | Accepted |
| [0038](0038-two-secrets-for-a-session-at-home.md) | Ask for two secrets in a session at home | Accepted |
| [0039](0039-people-share-a-server.md) | Let several people share a server, invited by an admin | Accepted |
| [0040](0040-tell-an-app-whose-space-it-is.md) | Tell an app whose space it reaches, by a name of its own | Accepted |
| [0041](0041-an-app-may-stretch-the-passphrase-itself.md) | Let an app do the passphrase's Argon2id elsewhere | Accepted; in part changed by [0056](0056-the-home-link-may-encrypt-in-a-worker.md) |
| [0042](0042-suspending-ends-accesses-for-good.md) | End the accesses of a suspended person for good | Accepted |
| [0043](0043-backup-is-one-archive-restore-ends-access.md) | Back up into one archive, and end every access on restoring | Accepted |
| [0044](0044-limits-by-person-and-a-reserve-on-the-disk.md) | Limit what a person stores, and keep a reserve on the disk | Accepted |
| [0045](0045-delete-what-an-app-has-stored.md) | Let people delete what an app has stored, and start it anew | Accepted |
| [0046](0046-translate-the-pages-keep-choices-in-the-browser.md) | Translate the pages as Kumbukumbu does, and keep the choice in the browser | Accepted |
| [0050](0050-the-vault-knows-whose-data-it-is-for.md) | Bind the key on a device to the space it was made for | Accepted |
| [0055](0055-the-app-names-the-route-for-each-call.md) | Let the app name the route for each call to the internet | Accepted |
| [0056](0056-the-home-link-may-encrypt-in-a-worker.md) | Let the home link encrypt in a worker of the app | Accepted |
| [0060](0060-merging-a-release-sets-its-tag.md) | Merging a release sets its tag | Accepted |
