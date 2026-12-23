# 0025. Sign access tokens with a secret of the server, and let the grant say what they allow

- **Date:** 2026-12-23
- **Status:** Accepted
- **Decided by:** the plan for the sync backend, after the post-quantum check Chris asked for
- **Spec:** [design](../hestia-v1-design.md), section 8. Replaces what [0017](0017-which-origins-may-call.md) says about a public signing key

## Context

Access tokens were signed with ES256, an elliptic curve, and the public key could be fetched. A quantum computer could compute the private key from it and make tokens for every account. Yet nobody but Hestia itself ever checks these tokens.

## Decision

- HS256 with 256 random bits, made at the first start and never given out. `/oauth/jwks` and `jwks_uri` are gone.
- A token holds only the ID of its grant. Organisation, space, domain and scopes are read from the grant's row at each request, which was looked up anyway.

## Why

- A shared secret of 256 bits is safe against quantum computers as far as anybody knows; an elliptic curve is not.
- What a token does not claim cannot be claimed wrongly. Even with the secret, a forger would have to guess the random ID of a living grant.
- Post-quantum signatures would do as well, but they are ten times as large and solve a problem we don't have.

## Consequences

- A second service that checks tokens must ask core, or share its secret. The relay of the home link will have to decide this.
- Tokens given out before the update are refused once; apps renew them without anyone noticing.
