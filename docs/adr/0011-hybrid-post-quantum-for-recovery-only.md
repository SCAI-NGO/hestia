# 0011. Hybrid post-quantum wrapping for organisation recovery only

- **Date:** 2026-12-22
- **Status:** Accepted
- **Decided by:** Chris, with Lyra (Gate 1)
- **Spec:** [design](../hestia-v1-design.md), sections 7.3 and 11

## Context

Content should stay safe from a future quantum computer. Only public-key cryptography is at risk, and Hestia needs it for content in one place: wrapping a member's key for the organisation.

## Decision

- That wrapping combines X25519 with ML-KEM-768. The private key is made in the administrator's browser and stays offline.
- Everything else that protects content is symmetric with 256-bit keys, the home link's link key included.
- OPAQUE stays as it is and protects the login only (record 0006).

## Why

- Combining both means an attacker has to break both.
- Rejected: post-quantum schemes everywhere, more code and risk where symmetric keys already do the job.

## Consequences

- The library for ML-KEM is chosen, reviewed and pinned when Pro Mode is built (step 5).
- Clients must remember the organisation's public key and warn when it changes, or the server could swap it.
