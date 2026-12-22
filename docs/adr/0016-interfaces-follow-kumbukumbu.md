# 0016. Interfaces follow Kumbukumbu's design

- **Date:** 2026-12-22
- **Status:** Accepted
- **Decided by:** Chris (2026-12-22)
- **Spec:** none; the reference is Kumbukumbu's `web/src/index.css` and `web/src/theme/`

## Context

Hestia has three interfaces: account, administration and sidecar (design, section 9.2). The design says what they do, not how they look.

## Decision

- They take Kumbukumbu's look: its colour tokens, IBM Plex Sans and Mono, its forms and spacing, with React and Tailwind.
- In the end users get the same choices: language, themes by day and by night, text size, each kept on the device.
- The walking skeleton uses the tokens and the default theme. The choices come later.

## Why

- Chris likes it, and it is ours: known to work, tested for contrast.
- Tokens from the start make the themes a later addition, not a rewrite.

## Consequences

- Components use tokens only, never fixed colours; white-label colours (record 0010) replace token values.
- Code taken from Kumbukumbu is AGPL-3.0-or-later and may go into `apps/`, not into `packages/` or `examples/`.
- A UX review comes before the specification of each new interface.
