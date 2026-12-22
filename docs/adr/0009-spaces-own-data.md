# 0009. Let spaces own the data

- **Date:** 2026-12-22
- **Status:** Accepted
- **Decided by:** Chris, with Lyra (Gate 1)
- **Spec:** [design](../hestia-v1-design.md), section 4; [project spec](../hestia-project-spec.md), section 7.10

## Context

Shared team spaces are planned for after v1. If records belonged to users, sharing would mean changing the storage model.

## Decision

- Records, blobs, sequences and envelopes belong to a space and an app domain. v1 creates exactly one personal space per user and shows nothing of it.
- Space and domain come from the token, never from the request.

## Why

- A column now is cheaper than a migration of everyone's data later.

## Consequences

- Every storage query carries space and domain from the first version, although each user has only one space.
