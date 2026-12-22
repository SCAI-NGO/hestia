# 0018. Normalise passwords in the client before OPAQUE

- **Date:** 2026-12-22
- **Status:** Accepted
- **Decided by:** settled while building the walking skeleton
- **Spec:** [design](../hestia-v1-design.md), section 7.1

## Context

The same password can reach the browser as different characters. An "é" is one code point on some systems, and an "e" with an accent on others; some keyboards write a no-break space where others write a plain one. OPAQUE compares exactly, so such a password would work on one device and be wrong on the next. The server cannot help: it never sees the password.

## Decision

- Before it goes into OPAQUE, a password is mapped as the OpaqueString profile of RFC 8265 does: every non-ASCII space (Unicode category Zs) becomes U+0020, then the whole is normalised to NFC. Case and width stay as typed.
- The client does this, when the account is created and at each sign-in. **Every client that signs in must do the same.**
- The minimum of 12 characters is counted, and the two entries are compared, after the mapping.
- The characters OpaqueString forbids, such as control characters and code points Unicode has not assigned yet, are not refused.

## Why

- A published profile is better than a rule of our own: others can implement it from the RFC.
- Refusing characters needs tables that depend on the Unicode version. Two clients with different versions could disagree, and one would refuse a password the other has accepted. The refusal would protect nothing either: OPAQUE takes any bytes.

## Consequences

- **Changing the mapping later locks people out,** those whose password it would map differently, and the server cannot tell who they are. A change would need the old mapping tried as well.
- A client that leaves the mapping out works with plain ASCII passwords and fails with some others, so it needs a test with accents and spaces.
- A password with characters newer than the browser's Unicode version may still differ between two browsers. That is rare, and accepted.
