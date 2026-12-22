# 0002. One SQLite database per organisation, one core process

- **Date:** 2026-12-22
- **Status:** Accepted
- **Decided by:** Chris, with Lyra (Gate 1)
- **Spec:** [design](../hestia-v1-design.md), sections 3 and 10

## Context

Hestia must run on a small VPS without PostgreSQL, Redis or Kubernetes, and keep organisations strictly apart. Chatsundere needed PostgreSQL row locks to make a batch atomic.

## Decision

- Each organisation has its own SQLite database and blob folder. A small control database holds organisations, users, apps, tokens and the audit log.
- Exactly one core process writes. Rate limits and change signals live in its memory, revocations in the control database.
- Commits are durable (`synchronous=FULL`). Tenant databases open on demand and close when idle.

## Why

- Measured in Stage A on two cores and a fast disk: a commit of 100 records takes 2 ms at the median, opening and querying one database 0.13 ms, 1,000 open databases 185 MB.
- A query that forgets a filter still cannot reach another organisation: its data is in another file.
- SQLite's single writer replaces the row locks and makes the sequence gapless by itself.
- Rejected: one shared database, where every query is a chance to leak; PostgreSQL, one more thing to install and run.

## Consequences

- No second core process in v1: scaling out, or a deployment without a pause, needs a new decision.
- Migrations run per database when it opens; a failed one blocks only that organisation.
- Open databases cost about three file handles each, so the pool has a limit.
