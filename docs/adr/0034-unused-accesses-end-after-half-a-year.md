# 0034. End an access nobody has used for half a year

- **Date:** 2026-12-23
- **Status:** Accepted
- **Decided by:** the security audit before 0.1.0-pre.1; the length is a call
- **Spec:** [audit report](../audits/2026-12-23-before-0.1.0-pre.1.md)

## Context

A refresh token had no end. One on a forgotten laptop, or in an old copy of its disk, would have worked for ever. RFC 9700 (4.14.2) recommends that refresh tokens expire when the client has been inactive for some time.

## Decision

Once an hour the server ends every access whose newest refresh token is more than 180 days old.

## Why

- Whoever uses an app twice a year never notices.
- **Weighed: 30 days,** as for the sign-in to Hestia's page. A tablet that comes out on holidays would have to connect each time.
- **Weighed: a fixed end for every access.** It would hit people in the middle of their work and protect no better.

## Consequences

- After half a year without use an app says "signed out". The vault and unsent changes stay on the device; signing in again is enough.
- A server whose clock jumps far ahead ends everybody's access. People sign in again.
