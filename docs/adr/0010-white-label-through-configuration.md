# 0010. White-label through configuration

- **Date:** 2026-12-22
- **Status:** Accepted
- **Decided by:** Chris (Gate 1, question 5)
- **Spec:** [design](../hestia-v1-design.md), section 12.1

## Context

The software is called Hestia. Hosted products built on it have a brand of their own.

## Decision

- Name, logo, colours, sender details, support address, imprint and privacy links come from configuration. The default brand is Hestia.
- Two things stay fixed: the link to the source code and the technical name in `/.well-known/hestia`.

## Why

- One codebase for our own and others' products.
- The AGPL requires the source link of a network service; apps need the technical name to recognise the server.

## Consequences

- No visible text may hard-code "Hestia". A test build with a second brand checks this.
- Brand colours must work with the themes of record 0016.
