# Operations and comfort: backup, limits, languages

- **Date:** 2026-12-24
- **Status:** built; the scope decided by Chris (2026-12-23), the details by Claude, for Chris to confirm
- **Belongs to:** sections 3, 10 and 12 of the [design](../../hestia-v1-design.md). It says only what they leave open.
- **Decisions:** [0043](../../adr/0043-backup-is-one-archive-restore-ends-access.md) to [0046](../../adr/0046-translate-the-pages-keep-choices-in-the-browser.md), with their reasons

## 1. Backup, restore, verify

`apps/core/src/backup/`, called by `src/cli.ts`.

- **The archive** is a plain tar: for each organisation `orgs/…/data.sqlite` and its files, `control.sqlite`, then `manifest.json`. Organisations come before the control database, so that nothing in there names an organisation the archive lacks. A file that was damaged before is in it as it is, and the operator is told.
- **The snapshot** lies in `.backup-…` in the data folder, files as hard links, so it takes hardly any room but that of the databases. The server's next start clears away what an interrupted one leaves.
- **Restoring** unpacks to `.restore` beside the data, checks every hash and every database, then swaps. A server that finds a half-done swap does not start.
- **A running server** is recognised by its lock on the database.
- `verify` without an argument checks the data in place, `verify -` an archive.

## 2. Limits

- `usage` holds the bytes for each space and domain, kept by triggers.
- Order of rule: the person's own limit, else `HESTIA_SPACE_LIMIT_BYTES`, else none.
- The page warns at 80 % and at 95 %.

| Situation | Answer |
|---|---|
| The write makes the space larger, and it would be above the limit | 507 `space_full` |
| It would touch the disk's reserve, or the disk is full | 507 `disk_full` |
| It makes the space smaller, or leaves it as it is | goes through |
| A wrapped key | goes through |

## 3. New endpoints

| Endpoint | For |
|---|---|
| `GET /api/v1/usage` | Apps with the right `records`: `bytes` of their own domain, `left` for the person |
| `GET /auth/storage` | The page: the limit, and the bytes of each domain |
| `POST /auth/storage/delete` | Deletes a domain's data; with the password |
| `POST /auth/password/start`, `/finish` | A new password; with the old one |
| `POST /auth/people/limit` | An admin sets a person's limit; with the password |
| `GET /auth/server` | Admins: version, free space, reserve, last backup |

"With the password" is the proof from `POST /auth/confirm`, as for changes to people. It works once, within a minute.

A new password ends the other sign-ins to Hestia and any open sign-in link. Apps stay connected: they never had the password, and the page says how to remove one that is a stranger's.

## 4. Languages and colours

`apps/ui` has the list of languages, the loading, the schemes and the choice at the foot of the page. Each set of pages has its own `locales/`. To add a text: `en.ts` first, then the eleven others; `gapsIn` tells what is missing.

## 5. Left out

- Backups by schedule, to another place, or from the page.
- An export of one person's or one app's data.
- Limits per organisation, for the number of records, and for traffic.
- Language and colours in the examples.
