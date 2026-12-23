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

**The password for Hestia** never leaves the browser (OPAQUE). The page that asks for it comes from the server, so a hostile server could change it. The password opens the account, not the content.

## What the server does see

| What | Kept |
|---|---|
| Username, when the account was made, a record to check the password against | Until the account is deleted |
| Name, address and domain of each app that was let in, and when | Until the data is deleted; the access itself until it ends |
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
| Network addresses, to slow down guessing | In memory only, never written |
| **When something is written, how often, and by which device's access** | Not written down, but visible to whoever watches the running server |

**What is deleted leaves the disk as well:** the databases overwrite it, and their logs are emptied once an hour. Backups, snapshots and the way an SSD works may keep it longer.

The server writes no request, address, token or content into its log. A reverse proxy, the hosting company or a network can keep records of their own that Hestia has no say in: who connected from where, when, and how much was sent.

## The home link

An app and the program on the person's own computer encrypt everything they say to each other, with a key that only the two have.

| Who | Questions, answers, keys, paths | Which service | Who, when, how much |
|---|---|---|---|
| The app, unlocked, and the program at home | Yes | Yes | Yes |
| The service at home, such as Ollama | Its own | Itself | Its own |
| Hestia's server, its operator, the hosting company, a reverse proxy | **Never** | **Never** | Yes, lengths rounded up |

The program at home keeps the links' keys in a file on that computer: readable for whoever can read the files of its user, or encrypted with a password if the person chose that. It writes no request and no name of a service into its log.

## Still to come

The **proxy** for providers that refuse browsers will see everything that passes through it: questions, answers and the key for the provider. So will the provider. It can be switched off, and an app can ask the provider directly instead. This page will name it when it is there.
