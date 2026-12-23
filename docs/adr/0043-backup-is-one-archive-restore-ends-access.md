# 0043. Back up into one archive, and end every access on restoring

- **Date:** 2026-12-24
- **Status:** Accepted
- **Decided by:** the maintainer that it is built; how, Claude, for the maintainer to confirm
- **Spec:** [operations and comfort](../superpowers/specs/2026-12-24-operations-design.md)

## Context

Section 12 of the design asks for `backup`, `restore` and `verify`, and a new epoch with each restore. Putting back a copied data folder does harm that nobody sees: the epoch stays, so devices silently miss what is written afterwards, and a device that was locked out after the copy is let in again. Both were reproduced on 0.1.0-pre.1.

## Decision

- `cli.ts backup` writes one tar archive to its output: a snapshot of each database, the files, and at the end a manifest with the size and SHA-256 of each. Without the manifest an archive is not whole.
- `restore` reads and checks everything before it changes anything. It needs a stopped server, and `--replace` if there are accounts already; what was there is put aside, not deleted.
- **It gives the server a new epoch, and ends every sign-in, access, invitation and open code.** Passwords, roles, suspensions, home links and allowed addresses are as in the backup, and it says so.
- Backups are not encrypted by Hestia, and are not made by the pages.

## Why

- **Through the output:** nothing has to be mounted or cleaned up, and it can be piped into `age`, `restic` or `ssh`.
- **Snapshots with `VACUUM INTO`** instead of SQLite's online backup, which Bun does not offer. They are as consistent, and leave out what was deleted.
- **Weighed: keep the accesses.** People would be spared a sign-in. But the backup cannot know who was locked out since, and that is exactly the device to keep out.
- **Weighed: a button on the page.** Whoever got hold of an admin's browser could take all metadata and the signing key along. And a restore needs the server to be stopped.
- **Weighed: encrypt the archive ourselves.** One more key to lose, and tools for it exist.

## Consequences

- Spaces keep their names ([0050](0050-the-vault-knows-whose-data-it-is-for.md)), so no device asks whose key it has.
- After a restore, each person signs in and connects each app again.
- Whoever has the archive has what the server's disk has, except for content that apps encrypt. The README says to encrypt it.
- A removed device keeps its old key: what was signed out after the backup should be signed out again in the app, so that the vault's key changes.
- The operator has to schedule backups. The admin's page shows when the last one was made.
