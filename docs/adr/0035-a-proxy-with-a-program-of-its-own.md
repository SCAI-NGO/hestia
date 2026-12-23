# 0035. Relay blocked calls in a program of its own, to approved addresses only

- **Date:** 2026-12-23
- **Status:** Accepted
- **Decided by:** the maintainer: a proxy in Hestia for everyone. The rules below are calls made while building.
- **Spec:** [home link design](../superpowers/specs/2026-12-23-home-link-design.md), section 8

## Context

Many APIs do not answer a web page, because they do not send CORS headers. An app then needs somebody to make the call. Such a proxy sees keys and content in passing, and one that goes anywhere is a way into the operator's network.

## Decision

`apps/proxy` makes these calls at `/api/v1/proxy`, as a program and container of its own. It asks core about every call and keeps and logs nothing.

- The person approves each exact address, per app, on Hestia's page. "Any public address" exists, is off, and shows a red note.
- Only `https`, and only public addresses, judged by the IP it really connects to.
- Hestia's token travels in `X-Hestia-Authorization`, since `Authorization` belongs to the target.
- Each answer of the target carries its status in `X-Hestia-Status`. A redirect comes as 300.
- An app needs the scope `proxy`; `HESTIA_PROXY=off` leaves all of it out.

## Why

- **A program of its own:** it is the only part that talks to strangers. It has no access to the database, and a flood of calls cannot stop anyone from signing in.
- **Approval by the person:** an app that was let in to store notes must not reach the internet with the server's address unasked.
- **300 for redirects:** a browser follows a 3xx by itself, and would send Hestia's token to wherever it leads. The client library reads the real status and follows the redirect itself, if the new address is approved.
- **Weighed: a list of allowed addresses by the operator.** With one person per server it is the same person. It can come with organisations.
- **Weighed: rate limits per minute.** Streaming answers make them hard to choose. There are limits on calls at the same time: 64 per access, 2,000 in all.

## Consequences

- The operator and the hosting company could read what passes. Hestia's page, the README and the [declaration](../plaintext-declaration.md) say so.
- Clients other than ours have to know the three headers.
- A running call ends within 30 seconds of its approval being withdrawn. Once its token has run out this can no longer be checked, so it ends after an hour at the latest.
- Services that listen on the host's *public* address behind nothing but a firewall can be reached, if the person approves that address.
