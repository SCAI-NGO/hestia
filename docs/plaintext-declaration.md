# What the server sees

Every party that sees readable data, and when. It belongs to each release; whatever changes here is named in the changelog.

It holds for apps that use [`hestia-client`](../packages/client/README.md) or do the same. **An app that does not encrypt shows the server everything it stores,** and the server cannot tell.

| Who | Content of records and files | Names of records and collections | Keys |
|---|---|---|---|
| The person's device, unlocked | Yes | Yes | In use, in memory |
| The person's device, locked | No | No | Wrapped |
| Hestia's server, its operator, the hosting company | **Never** | **Never** | Wrapped: the recovery key's package, and a device code's for ten minutes |
| Reverse proxy in front (Caddy, Traefik) | Never | Never | Never |
| Backups of the server | Never | Never | As on the server |
| Whoever delivers the app's code | Never, unless they change the code | Likewise | Likewise |

This table is about what an app stores. [Calls to the internet](#calls-to-the-internet) that Hestia makes for an app are another matter: those it can read.

**The password for Hestia** never leaves the browser (OPAQUE). The page that asks for it comes from the server, so a hostile server could change it. The password opens the account, not the content.

## What the server does see

An **admin** of a server for several people sees on its page: names, roles, who is suspended or removed, when each account was made, how much space it uses and may use, open invitations and what admins did; how much is free on the disk, and when the last backup was made. Not when somebody signed in, nor which apps they use.

| What | Kept |
|---|---|
| Username, when the account was made, a record to check the password against | Until the account is deleted |
| On a server for several people: each one's role, whether they are suspended or removed, and since when they are removed | Until the account is deleted, 30 days after a removal |
| How much each app of a person has stored, and a limit an admin has set for the person | Until the data or the account is deleted |
| When the last backup was made | Until the next one |
| Open invitations: a hash of the link, the role, a suggested username, who made it and until when it works | Until used or withdrawn, or within an hour after it has run out |
| What admins did: who invited, suspended, removed and so on, and when. Accounts by their number, no names | A year |
| Name, address and domain of each app that was let in, and when | Until the data is deleted; the access itself until it ends. After an account is deleted, an entry without the person stays, so that the app can still be told that it is signed out ([why](adr/0017-which-origins-may-call.md)) |
| For each record: a number for it and for its collection, its revision, its encrypted size, and which collection numbers belong together | Until it is replaced or deleted; a deleted one leaves a marker with the **day** |
| Part of that: how far a revision is from the one before. It says roughly how often that device has written in this app so far, and so may tell devices apart. | Likewise |
| For each file: a number, its size to the byte, a checksum of the encrypted file, the day it was stored | Until it is deleted |
| That a file is the same as one stored before, under the same name. The number is made from both, so that a broken upload can go on. | Likewise |
| In front of each record and file: which of the vault's keys it was encrypted with, counted from 1. So also what was written before devices were signed out, and what after. | Likewise |
| A random number for the vault, how many keys it has, and so how often other devices were signed out | Until the data is deleted |
| That a recovery key exists, and that a device was let in within the last ten minutes | Until deleted, or run out |
| When a person let an app in | No limit yet; an access nobody uses ends after half a year |
| Sign-ins to Hestia's page that are still good, and when they began | 30 days at most, or until other devices are signed out |
| For each home link: its name, when it was added, and a hash of its credential | Until it is removed |
| Which addresses on the internet each app may reach through Hestia, or has asked for | Until withdrawn, or the app is removed; unanswered ones for a week |
| Network addresses, to slow down guessing | In memory only, never written |
| **When something is written, how often, and by which device's access** | Not written down, but visible to whoever watches the running server |

**An app** learns how much it has stored, and how much room the person has left in all their apps together, if there is a limit.

**A backup** holds everything above and what the table at the top says, and nothing readable of what apps encrypt. Which language and colours someone has chosen stays in their browser.

**What is deleted leaves the disk as well:** the databases overwrite it, and their logs are emptied once an hour. Backups, snapshots and the way an SSD works may keep it longer.

The server writes no request, address, token or content into its log. A reverse proxy, the hosting company or a network can keep records of their own that Hestia has no say in: who connected from where, when, and how much was sent.

## The home link

An app and the program on the person's own computer encrypt everything they say to each other, with a key that only the two have.

| Who | Questions, answers, keys, paths | Which service | Who, when, how much |
|---|---|---|---|
| The app, unlocked, and the program at home | Yes | Yes | Yes |
| The service at home, such as Ollama | Its own | Itself | Its own |
| Hestia's server, its operator, the hosting company, a reverse proxy | **Never** | **Never** | Yes, lengths rounded up |

The program at home keeps the links' keys in a file on that computer: readable for whoever can read the files of its user, or encrypted with a password if the person chose that. What is taken out of that file is overwritten; an SSD or a snapshot may keep it longer. It writes no request and no name of a service into its log.

## Calls to the internet

For APIs that refuse browsers, somebody has to make the call. **This is the one place where Hestia's server handles readable content.**

| Who | Hestia makes the call | The computer at home makes it |
|---|---|---|
| Hestia's server | **Everything: questions, answers, the key for the provider.** In memory while it passes, never written | **Never**; who, when, how much |
| Its operator, the hosting company | **Could read it all,** by changing or watching the server | As above |
| A reverse proxy in front | The same, for as long as it passes | As above |
| The program at home | Nothing | Everything, never written |
| The provider | Everything, and the server's network address | Everything, and the home's network address |

The app names one of the two for each call, and the library never takes the other instead. It does not store which one: an app that remembers a choice should keep it encrypted.

Kept, on the server or at home: which addresses each app may reach, and those it has asked for, until they are withdrawn or the app is removed. On the server an unanswered question goes after a week. Not kept: that a call was made. The operator can switch Hestia's proxy off, with `HESTIA_PROXY=off`.
