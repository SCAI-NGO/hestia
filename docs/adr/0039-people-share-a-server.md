# 0039. Several people share a server, invited by an admin

- **Date:** 2026-12-23
- **Status:** Accepted
- **Decided by:** Chris (that it lives in Hestia, with Chatsundere's process); the details by Claude, for the maintainer to confirm
- **Spec:** [people](../superpowers/specs/2026-12-23-people-design.md)

## Context

Closed groups will share one installation. The design has this as "Pro Mode", after the walking skeleton. Chatsundere has invitations and administration that work, but there the login also unlocks the master key. Here it must not.

## Decision

- `HESTIA_GROUP=on` brings invitations and a page "People" for admins. Off is the default.
- One organisation, a space for each person. All admins are equal, and nobody changes their own role or state.
- An invitation is a link with a 256-bit secret behind the `#`, for one use, for at most 30 days.
- A forgotten password is replaced by a link from an admin or the command line. It ends all accesses of that person and opens no content.
- A removed person can read for 30 days and write nothing. Then everything of theirs is deleted.
- Every change to people asks for the admin's password again.

## Alternatives

- **Accounts in each app's own server:** every app would build them again, and an app such as Chatsuki would need a server only for that.
- **One primary admin,** as Chatsundere has it: whoever loses that one loses the group. The command line is the way back instead.
- **A short code to type:** few bits, so it needs limits and lockouts. A QR code does the same without.
- **Ending a removed person's accesses at once:** simpler, but takes their data away from them. Suspending does that, for whoever must be out now.

## Consequences

- An admin can take over a member's account with a sign-in link. That shows ciphertext, and lets them overwrite or delete it. The person notices, since their own sign-in ends. The operator could do as much all along.
- The proxy reads what passes. In a group its operator is not the person whose calls these are: `HESTIA_PROXY=off`, or say so to the group.
- The control database now keeps a list of what admins did for a year. It holds account IDs, no names, so a deleted account leaves none.
- Limits for each person's space are still missing.
