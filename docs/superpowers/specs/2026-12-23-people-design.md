# People: several persons on one Hestia

- **Date:** 2026-12-23
- **Status:** built; the main point decided by Chris (2026-12-23): accounts, invitations and administration for closed groups live in Hestia
- **Belongs to:** step 5 of the [design](../../hestia-v1-design.md), "Pro Mode". Of its four parts this has invitations, roles and the admin's page. Organisation recovery is not in it.
- **Taken from:** Chatsundere's `apps/auth-service` (invitations, administration of users) at `0fab153`, for `apps/` only. The process, not the code: the keys are different here.

## 1. What it is for

A group that knows each other shares one server: a family, a club, a small team. Each has an account and a space of their own. Nobody sees another's data, not even that there is any, except the admin, who sees how much space each uses.

**An account decides who may fetch and store ciphertext. It opens nothing.** Keys come from the app's passphrase, never from Hestia's password. That is why an admin can help with a forgotten password without being able to read anything.

## 2. Switching it on

`HESTIA_GROUP=on`. Off by default: a server for one person stays as it is, without a page about people. `/.well-known/hestia` then says `"mode": "pro"`.

Switched off again, everybody keeps their account and data; only the page and invitations are gone.

`HESTIA_APP_URL`: where new people go once they have an account. A plain link, with a query or a fragment if the app takes the server's address that way. Hestia knows nothing about the app.

**Nothing here knows an app or what it stores.** The one new entity is the invitation: a hash, a role, an end, who made it. It is about access, and any app can be used by whoever comes in.

## 3. Roles

| Role | May |
|---|---|
| Member | use apps, manage their own access |
| Admin | the same, and everything on the page "People" |

- All admins are equal. There is no first one who cannot be touched.
- **Nobody changes their own role or state.** So whoever acts is an admin before and after it, and there is always one. The check and the change are one transaction: of two admins who demote each other at the same time, one is too late.
- The operator has the command line (section 7).

## 4. Invitations

- Only an admin makes them: for a member or an admin, for 1, 7 or 30 days, with a suggested username if they like.
- A link and the same as a QR code, shown once: `https://hestia.example/join#<secret>`. The secret has 256 random bits. Behind the `#` it reaches no server and no log by itself; the page sends it in the body of a request. The server keeps its hash.
- It works once. Of two people who use it at the same moment, one gets the account.
- **Opening the link does not use it up;** making the account does. Messengers open links for a preview.
- Used up, expired, withdrawn and made up all give the same answer.

**A new sign-in link** is the same thing for an account that exists: for a forgotten password. Using it sets a new password and ends every sign-in and every app's access of that person, and voids the links they have made as an admin, since nobody knows who had the old one. Until it is used, everything stays as it is. It lasts a day. Making another one, suspending or removing the person voids it. It also takes back which addresses the apps may reach through the proxy (since the [audit](../../audits/2026-12-23-people.md)).

## 5. Suspending and removing

| | Sign in | Apps read | Apps write | Home link, proxy | Data |
|---|---|---|---|---|---|
| Suspended | no | no | no | no | stays |
| Removed, for 30 days | yes | yes | **no** | no | stays |
| After that | the account no longer exists | | | | deleted |

- Both work at once, also on a running access: each request looks the person up, and once more when its body has arrived.
- **Suspending ends the accesses for good.** After reinstating the person signs in and connects their apps again (since the audit, [0042](../../adr/0042-suspending-ends-accesses-for-good.md); before, reinstating brought them back).
- An open line for changes ends with its next word, within 25 seconds at the latest. An open home link ends when the relay next asks, a running call through the proxy when it is finished.
- Within the 30 days a removed person can be taken back. The username stays taken until then.
- After 30 days the hourly tidying deletes the account, its records, key envelopes, files, home links and accesses. Data first, account last: broken off, it goes on the next time.

## 6. Confirming

Making an invitation, and every change to a person, asks for the admin's own password. An unlocked browser is not enough to let somebody in or to throw somebody out. OPAQUE runs once more; the server then gives out a proof that is good for one action within a minute, for this person only. Withdrawing an invitation needs none.

## 7. Command line

```sh
docker compose exec core bun src/cli.ts people          # who there is
docker compose exec core bun src/cli.ts link <username> # a new sign-in link
```

For the admin who has forgotten their password. It works without `HESTIA_GROUP`, too, and so is the way back for a server with one person.

## 8. What the admin sees

Username, role, state, day of joining, space used; open invitations; and what admins have done: who was invited, joined, suspended and so on, by whom and when, for a year.

Not: sign-ins, when somebody was last there, which apps they use, how many records they have.

## 9. The pages, reviewed before building

As a visitor on a phone, against the rules of the interface (record 0016):

1. **People is a page of its own,** one tap from the account page, and only admins see the way there. On the account page itself it would push the person's own things down.
2. **Inviting asks for as little as possible:** the defaults are member and seven days, the username may stay empty. The password is in the same form, so there is no second step.
3. **The link is shown once and says so.** "Done" puts it away; leaving the page does as well.
4. **Each person has one button,** "Change…", which unfolds what can be done with a sentence on what it does. Suspending and removing next to each other need those sentences.
5. **The password is asked for where the action is,** not in a dialogue on top.
6. **The join page says whose server it is,** what the account is and what it is not: this password does not open the apps' data.
7. **Someone already signed in** in this browser is told that joining signs that account out here.
8. **A link that no longer works** says what to do: ask for a new one.
9. **A removed person** is told on their account page until when they can fetch their data.

## 10. Left out

- Notes and labels on invitations, codes to type: a link and a QR code do.
- Limits for each person's space. The admin sees what is used; one person can fill the disk.
- Several organisations on one server, organisation recovery, lists of addresses for the proxy, e-mail.
- Changing one's own password without an admin.

## 11. Tests

An invitation used twice, by two at once, expired, withdrawn, made up; every route of the API with another member's data, made by an honest invitation; members and strangers at the admin's routes; an admin of another organisation; actions without, with a used, an old and another person's proof; two admins at once; suspending and removing on a running access; what is gone after 30 days, rows and files; a new link ends the old access and leaves the data; walking the whole way in a browser with two people.
