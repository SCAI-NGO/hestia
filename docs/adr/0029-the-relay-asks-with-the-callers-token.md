# 0029. Let the relay ask core with the caller's own token

- **Date:** 2026-12-23
- **Status:** Accepted
- **Decided by:** the plan for the home link
- **Spec:** [home link](../superpowers/specs/2026-12-23-home-link-design.md), section 2. Answers what [0025](0025-access-tokens-with-a-shared-secret.md) left open

## Context

The relay, `apps/link`, runs apart from core: it takes in what strangers send, and must not lie next to the databases. Yet it has to know who may reach which home.

## Decision

The relay has no secret and no rights. It shows core the token or credential it was given, at the endpoint that is there for its owner anyway: `GET /api/v1/link/homes` for apps, `GET /link/home` for the program at home. It asks again every 30 seconds.

## Why

- Whoever takes over the relay can ask about those who are connected at that moment, and about nobody else.
- A shared secret would be one more to create, keep and change, and would open every account.
- Asking again is what makes removing an app or a home take effect while a connection is open.

## Consequences

- Two small requests per connection and minute, inside the server.
- If core does not answer, running connections stay and new ones are told to come again.
- A home counts as online while the relay asks about it, so core needs no message from the relay.
