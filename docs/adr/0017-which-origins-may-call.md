# 0017. Let every origin find and register, only approved ones use the rest

- **Date:** 2026-12-22
- **Status:** Accepted
- **Decided by:** Chris, by approving the walking skeleton's plan (2026-12-22), for discovery and registration; the rest was settled while building it
- **Spec:** [design](../hestia-v1-design.md), section 8; [plan](../superpowers/plans/2026-12-22-walking-skeleton.md), first of its four open points

## Context

Section 8 says that CORS headers are sent only to approved origins. It leaves open how an app on another origin gets that far: it must find the server and register before anyone can approve it. Nor does it say what happens to an origin whose access has ended.

## Decision

- Discovery (`/.well-known/hestia`), the OAuth metadata, the public signing key and registration answer every origin.
- The token endpoint and `/api/v1` send CORS headers only to approved origins. An origin is approved once a person has let an app there in.
- It stays approved after its access has ended.
- Credentials are never allowed: apps send tokens, and the cookie is for Hestia's own pages, which no other origin can read.

## Why

- Without the first point no browser app could ever connect. What these endpoints say is public and names no account, and a registration has no rights.
- Without CORS headers a browser hides the answer. An app whose access has ended would see a failed connection instead of a refused token, and could not tell "signed out" from "server unreachable".
- CORS does not guard the data; the token does, and it is checked at each request. Dropping an origin would add no protection.

## Consequences

- Anyone can register from anywhere, so registration needs its limits: ten a minute for each address, at most 10,000 waiting, gone after 15 minutes.
- An origin that was approved once can go on calling the API. Without a valid token it gets only errors.
- Every new endpoint has to be put in one of the three groups: open to all, for approved origins, for our own pages.
