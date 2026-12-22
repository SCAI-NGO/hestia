# 0005. Expire deletion markers after 180 days

- **Date:** 2026-12-22
- **Status:** Accepted
- **Decided by:** Chris, with Lyra (Gate 1)
- **Spec:** [design](../hestia-v1-design.md), sections 4.1 and 5.3

## Context

A deletion must reach devices that are offline, and a hostile server should not be able to invent one. Chatsundere kept unauthenticated markers for ever (W4, W7).

## Decision

- A deletion is a write like any other: a new `rev`, `deleted` set, and a marker the app authenticates in `body`.
- The server removes markers 180 days after receiving them and publishes the oldest sequence it can still serve completely.
- A device with an older cursor compares everything. Records it once synced that are gone count as deleted and go to local trash; records it never uploaded stay.

## Why

- Without an expiry, storage grows with everything ever deleted.
- 180 days covers a device left in a drawer for a season. It is a judgement, not a measurement.

## Consequences

- The server keeps the day it received a deletion.
- A full comparison relies on absence, which no marker proves: a hostile server could use it to make old devices drop records. That is why they go to trash and are not erased.
