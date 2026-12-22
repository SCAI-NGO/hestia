# 0001. Record architecture decisions

- **Date:** 2026-12-22
- **Status:** Accepted
- **Decided by:** Chris (project spec, section 11)
- **Spec:** [project spec](../hestia-project-spec.md), section 11

## Context

The design settles a lot at once, and later decisions will change parts of it. Someone who asks "why is it like this?" should not have to compare versions of a long document.

## Decision

Every decision that shapes the architecture, the security model, the data format or a lasting behaviour gets a record here, in the shape of `template.md`, in the pull request that makes it. A changed decision is a new record that supersedes the old one; records are not rewritten.

## Why

- The same practice works in Kumbukumbu, our reference repository.
- Superseding keeps visible what we thought and when it changed.

## Consequences

- Records 0002 to 0014 are the thirteen decisions of section 16 of the design, in its order.
- Records are public. A security decision says what we do and why, never which confidential finding led to it.
