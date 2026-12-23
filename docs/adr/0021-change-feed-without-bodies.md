# 0021. Offer the change feed without bodies

- **Date:** 2026-12-23
- **Status:** Accepted
- **Decided by:** Chris
- **Spec:** [design](../hestia-v1-design.md), section 5.2

## Context

After a restore the epoch changes and every device compares everything it has. The feed as designed sends every body for that, although the device usually has nearly all of them. Kumbukumbu's sync core, which an app on Hestia will use as well, asks for versions first and fetches only what is missing.

## Decision

- `GET /records/changes` takes `bodies=false` and then gives collection, ID, revision, sequence and deletion only.
- The bodies follow through `POST /records/get`.
- The feed index stays as it is.

## Why

- Measured with 35,800 synthetic records: 1.1 MB without bodies, 88 MB with them, both before base64url and JSON.
- An index that also holds the listed columns would bring reading this list from 35 ms to 9 ms. That is not worth a larger index: the full list is rare.

## Consequences

- A device needs a table of its own from record ID and revision to what it holds, since names and content hashes are inside the ciphertext.
- An empty device still asks for the bodies: that is one pass instead of two.
