# 0040. Tell an app whose space it reaches, by a name of its own

- **Date:** 2026-12-23
- **Status:** Accepted
- **Decided by:** Claude, for the maintainer to confirm
- **Spec:** none; needed by apps that keep data on the device and share a server ([0039](0039-people-share-a-server.md))

## Context

Since several people share a server, two of them may use an app in the same browser. An app that works offline has the first one's data on the device. When the second one signs in, their space is empty, and the app takes it for a new server: it uploads everything into the wrong account. Nothing told an app that the person had changed.

## Decision

- The answer that brings the tokens has a field `space`: 128 bits in base64url, HMAC-SHA-256 of the space's ID and the app's domain, with a random key that the server makes once and keeps.
- `hestia-client` gives it as `space()`. What an app does with it is up to the app.

## Why

- The same on every device of a person and after each sign-in, without a new table.
- Different for each app: two apps cannot find out that they have the same person. The space's own ID would tell them.
- **Weighed: the username.** It is personal, an app has no need of it, and it may be given to somebody else after a deletion.
- **Weighed: a claim in the access token.** Apps must not read those, and [0025](0025-access-tokens-with-a-shared-secret.md) keeps them empty.
- **Weighed: comparing the vaults.** An empty space has none to compare.

## Consequences

- A server restored from a backup keeps its names. One set up anew has others, and to an app everybody on it is somebody else.
- An app that ignores the name still makes the mistake. The README of `hestia-client` says so.
- Shared spaces, if they come, have a name each without further work.
