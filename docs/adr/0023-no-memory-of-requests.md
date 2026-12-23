# 0023. Remember no requests: a repeated write shows itself

- **Date:** 2026-12-23
- **Status:** Accepted
- **Decided by:** Chris
- **Spec:** [design](../hestia-v1-design.md), section 5.1

## Context

Section 5.1 had every batch carry an idempotency key that the server remembers for 24 hours, so that a write whose answer was lost can be repeated safely. Every write names the revision it builds on and its own new one, though.

## Decision

- There is no idempotency key.
- A repeated write that had already arrived is answered with a conflict that carries the current record. If its revision and body are those that were sent, the app takes it for success.

## Why

- The compare-and-swap already keeps a repetition from being applied twice.
- Remembering would add a write to every batch and something to clean up every day.

## Consequences

- Every app has to compare before it reports a conflict. The SDK's README says so, and the example app does it.
- If another device has written in between, the repetition looks like an ordinary conflict and is merged like one. Nothing is lost, but the app may merge text with its own earlier version.
