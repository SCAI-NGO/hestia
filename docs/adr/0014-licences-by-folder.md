# 0014. AGPL for server and sidecar, Apache-2.0 for what apps build on

- **Date:** 2026-12-22
- **Status:** Accepted
- **Decided by:** Chris, with Lyra (Gate 1)
- **Spec:** [design](../hestia-v1-design.md), section 15

## Context

Improvements to a hosted Hestia should come back. An app that talks to Hestia should be free to choose its own licence.

## Decision

- `apps/` (server, proxy, link, sidecar) and `tools/`: AGPL-3.0-only. `packages/` (SDK, protocol, service classes) and `examples/`: Apache-2.0.
- Every source file has an SPDX header, every package its licence file. `pnpm licences` checks both, and that no Apache package depends on something incompatible.
- Contributions come under a DCO, not a CLA.

## Why

- Apache-2.0 over MIT: it includes a patent licence, covers contributions and excludes trademark rights.
- The licence follows the folder, so a glance at the path answers the question.

## Consequences

- Code from Chatsundere's AGPL services must not enter `packages/` or `examples/`.
- Chatsundere's `packages/crypto` may: its author released it as `LGPL-3.0-or-later OR Apache-2.0` (its ADR 0045, commit `0fab153`, 22 December 2026). Take it from that commit on, and name the source in the file. Its code is unchanged from the analysed commit `3c9a55b`.
- `examples/` as Apache-2.0 is our reading: the design does not name it, and example code exists to be copied.
