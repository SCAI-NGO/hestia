# Threat model

Against whom Hestia protects, with what, and where that ends. It goes with each release and refines section 11 of the [design](hestia-v1-design.md). It covers version 0.1: one server for one person or a group, records, files, the browser library, the home link and calls to the internet.

**The target is "C2Zero"** of Tidesson's protocol: the server's operator, whoever breaks into the server, the hosting company, and anyone who orders them to hand something over get no content, because they cannot, not because they promise not to. **Calls that Hestia's own proxy makes are outside of that:** the server reads them in passing. Whoever wants them inside lets the computer at home make them.

> **Hestia is built for that level and does not carry its label yet.** It has had four audits of its own, [of the server and the library](audits/2026-12-23-before-0.1.0-pre.1.md), [of the home link and both proxies](audits/2026-12-23-home-link.md), [of the server for several people](audits/2026-12-23-people.md) and [of backups, limits and the link worker](audits/2026-12-26-before-0.1.0-pre.2.md), but no independent one, and there is no way yet to check that a web app's code is the published one. Made-up data only.

## What is worth protecting

1. What people store: records, files, and the names of both.
2. The keys to it.
3. The account: who may read, write and delete.
4. That nothing is changed or left out unnoticed.

## Who attacks

| Attacker | Protected | Not protected |
|---|---|---|
| **Someone with the server's disk or a backup** | Content, names, keys. Tokens are stored as hashes only. | What the server [sees](plaintext-declaration.md). What was deleted within the last hour, or after the backup was made. Backups are not encrypted as a whole: names of accounts and all that the server sees are in them. Guessing a weak login password. The key that signs access tokens: with it and a running server someone can use an existing access, and still gets ciphertext. |
| **The operator, or someone who has taken over the server** | Content, names, keys. Changed, swapped and invented records or deletions do not open. | Withholding and deleting. Offering an older state, that of the vault's key included: noticed only by a device that saw the newer one. Reading the login password through a changed page. Watching who writes when. |
| **An admin of a server for several people** | Content, names of what is stored, keys: as with the operator | Taking over an account with a new sign-in link, which that person notices, as their own sign-ins and apps are cut off: it shows ciphertext, and lets the admin overwrite or delete it. Suspending or removing anyone. Letting in further admins, who stay when that admin goes: whoever removes an admin nobody trusts any more should look through the list. |
| **Another person on the same server** | Everything of the others, even that there is something | Filling the disk, if nobody has set a [limit](../README.md#how-much-people-may-store): Hestia then stops storing for everybody, while reading, deleting and signing in go on. Finding out, with an invitation in hand, whether a username is taken. Choosing a username that looks like another's: before an admin gives anyone rights or a link, the day of joining tells the two apart. **Using the same browser:** the SDK does not use one person's key for the other's data. What an app itself keeps there can still reach the other, unless it compares whose space it is ([`space()`](../packages/client/README.md#whose-data-it-is)). |
| **Someone who finds an invitation or a sign-in link** | It works once and not for long; an admin can withdraw it. The person it was meant for notices that it is used up. | Using it first. With a sign-in link they get the account, not the content. |
| **Someone who had a person's password or device** | A new sign-in link, once used, and a suspension end every sign-in and every app's access, also for requests that are under way. | Home links they have added in the meantime stay in the list on the person's page until removed. They reach nothing by themselves. |
| **Someone at a person's unlocked browser** | Changing the password and deleting an app's data need the password | Seeing which apps there are and how much they store, removing apps, allowing apps in and addresses |
| **A device that was signed out, after a backup was restored** | It stays out: restoring ends every sign-in and every access, and devices learn that the server is an older one | The vault's key and the passwords are those of the backup. If devices were signed out since, do it again. **Copying the data folder back by hand gives none of this.** |
| **Someone at an admin's unlocked browser** | Every change to people needs the password | Seeing the page, withdrawing invitations |
| **Someone who orders the operator to hand over data** | As above: there is nothing readable to hand over | Being ordered to watch from now on: times, sizes, network addresses |
| **Someone on the network** | Everything, through TLS 1.3 with the bundled Caddy. In current browsers its key exchange withstands quantum computers. | That a connection exists, and its size |
| **Another website, or a malicious app** | An app gets in only after the person agrees, sees its own domain only, and never the login. The page that asks cannot be framed, and takes no answer in its first moment. | What is in the domain the person has agreed to: an app that knows no key can still overwrite and delete there. Using up the person's room. Finding out which app addresses the server knows. |
| **A thief with a device that is off or locked** | Content and keys, behind passphrase or passkey | A weak passphrase. Overwriting and deleting on the server, with the tokens on the device, and letting apps in on Hestia's page, until another device signs it out. That ends one app's data access and every sign-in to Hestia; other apps on the device have to be ended as well, each in the app or on Hestia's page. |
| **A device that was signed out** | Whatever is written afterwards. It needs the login password to connect again. | What it has already read. **Together with a hostile server** it can also write records that look genuine, since devices still open what was encrypted with the older keys, and read what is written by devices from which the server hides the change. It also still has the key of the home link: such a server could let it in at home until the app is linked anew there. |
| **The operator, or someone who has taken over the server, and the home link** | What an app and the computer at home say to each other. Changed, repeated, dropped or swapped messages end the connection. The server alone cannot reach a service at home. | Cutting the line. Watching when, for how long and roughly how much. |
| **The operator, or someone who has taken over the server, and calls to the internet** | Everything, if the computer at home makes them. The app names the route for each call, and the library never takes another: hiding a home or its link makes the call fail. | Everything, if Hestia makes them. An app that takes Hestia when its own stored choice or the home is missing can be led there by a server that hides them; the [checklist](client-security.md) says to ask the person instead. |
| **An app that may make calls to the internet** | Addresses the person has not allowed. Anything in the network of the server or the home, also through a name that points there or changes in between. Both send no cookies. | Everything the allowed addresses offer, and sending them what it knows. With "any public address": the whole internet, under your address. A service that listens on the server's *public* address and is guarded only by a firewall, or by a list of addresses that lets the server's own networks in, or a router that answers on the home's public IPv4 address, if the person has allowed that address or any. |
| **An app with a home link** | Services it was not given, other addresses at home, what the service's own key is | Everything the services it was given can do |
| **Another device in the home network** | The pages at home: HTTPS, a password with five attempts a minute, a setup code from the log for the first visit. The keys of links and services never come back out of them. | A browser warning that was clicked through without comparing the fingerprint. What the program sends to services in the network without HTTPS. Keeping the person from signing in for as long as it keeps guessing wrong. |
| **Another program with pages on the computer at home** | The session: opened in the same browser it gets the cookie, but that alone opens nothing | One that later listens on the very same port, while the session lasts |
| **Someone with the disk or a backup of the computer at home** | Nothing by default, so that the program can start by itself. With "Ask for the password after a restart": the keys of links and services, and the credential for Hestia | A weak password. What was kept before the password was asked for, on an SSD or in a snapshot. The key of the pages' certificate: with it, someone in the home network can pose as the pages and learn the password. |
| **Someone who guesses passwords from outside** | Ten attempts a minute from one address, a hundred for one name; unknown names look like known ones | Many addresses against a weak password. IPv6 is counted by network (/64). |
| **Someone with a quantum computer, later** | Stored content, device codes, recovery keys, recorded connections as above, also those of the home link: its random key goes into every handshake | Login records taken from the server (OPAQUE): these lead to the account, not to the content |

## Where trust is needed

- **The app's code,** as with all encryption in a browser: whoever delivers it can change it. Host the app yourself, or use one from someone you trust.
- **The browser, the device and its random generator.**
- **Hestia's page while signing in.** A hostile server can learn the password there. It gains nothing it does not have already, unless the password is used elsewhere.

## Not covered

Someone who forces the person to unlock; a device that is taken over; malicious extensions of the browser; a flood of requests; whoever has the setup token before the owner uses it.

In a group, whoever runs the server is someone else than most of those who use it. Three things then weigh more: calls through Hestia's own proxy can be read there (`HESTIA_PROXY=off` ends that), the app's code should not come from the same person unless the group trusts them with it, and Hestia's page sees the password while it is typed.

## What is missing for the label

| Requirement | State |
|---|---|
| Encryption on the device, OPAQUE, key lifecycle (recovery, several devices, changing the key) | Built; [how](client-security.md) |
| This page and the [plaintext declaration](plaintext-declaration.md) | Here |
| AGPL-3.0 for everything that runs as a service | In place |
| Pinned dependencies, signed images, list of components for each image | In place for published images |
| No content or identifiers in logs | In place, checked automatically |
| **Security audit** | Our own: [before 0.1.0-pre.1](audits/2026-12-23-before-0.1.0-pre.1.md), [of the home link](audits/2026-12-23-home-link.md), [of the server for several people](audits/2026-12-23-people.md), and [before 0.1.0-pre.2](audits/2026-12-26-before-0.1.0-pre.2.md). An independent one is open. |
| **Client integrity:** web app bundles that can be rebuilt and checked | Open |
| **Images that others can rebuild bit by bit** | Open |
