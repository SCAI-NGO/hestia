# 0020. Answer this computer only, and the network through a second Compose file

- **Date:** 2026-12-22
- **Status:** Accepted
- **Decided by:** settled while building the walking skeleton
- **Spec:** [design](../hestia-v1-design.md), sections 3 and 12

## Context

`docker compose up` serves two people: one trying Hestia at home on `http://localhost:8080`, and one running it on a server at `https://…`. The first needs one port for this computer only, the second ports 80 and 443 for everybody. `HESTIA_PUBLIC_URL` tells which it is, but Compose cannot derive ports from an address.

## Decision

- `compose.yaml` alone publishes one port, on 127.0.0.1.
- `compose.server.yaml` replaces it by 80 and 443. `COMPOSE_FILE` in `.env` adds it, so every later command uses both, and `HESTIA_PUBLIC_URL` is then required.
- The port at home is `HESTIA_LOCAL_PORT`, from which the address follows.

## Why

- Every mistake ends closed. Without the second file nothing is open to the network, whatever the address; without the address Compose names what is missing; with an `http://` address, `http://localhost` included, core refuses to start (`HESTIA_HTTPS_ONLY`) and Caddy waits for core.
- Publishing 80 and 443 always was the alternative with one setting less. Those ports are often taken on a laptop, and opening them to try something out is a surprise.
- A variable for the address to bind to would let one word put passwords on the network in clear text.

## Consequences

- A server needs two lines in `.env`, and Compose 2.24.4 or newer for `!override`.
- Caddy's configuration is part of an image built here. Compose replaces a container when its image changes, but not when a mounted file does, so an update would have kept the old configuration without a word.
- Core publishes no port in either case. It trusts the last `X-Forwarded-For`, which holds only while Caddy is the only way in.
- Docker hands connections over IPv6 to an IPv4 network under one address, so those people share one limit on attempts. Until the network has IPv6 of its own, tested on a server that has it, the README advises against an AAAA record.
