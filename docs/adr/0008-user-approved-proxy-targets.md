# 0008. Let users approve their own proxy targets

- **Date:** 2026-12-22
- **Status:** Accepted
- **Decided by:** Chris, with Lyra (Gate 1)
- **Spec:** [design](../hestia-v1-design.md), section 9

## Context

A fixed list of destinations suits AI providers but breaks MCP, whose servers have arbitrary addresses. An open proxy would be abused.

## Decision

- Three kinds of target: templates shipped with Hestia, targets a user approves on Hestia's own page per exact origin, and internal targets the operator configures.
- Users need no administrator. An organisation can restrict its members to a list.
- Private, loopback, link-local and metadata addresses are blocked at the address actually connected to. Redirects are returned, not followed.
- The proxy is a process of its own without access to the data folder. On hosted instances it is off by default.

## Why

- Approval happens where the app cannot fake it.
- Rejected: a list maintained by us or by administrators, which is always missing the one server somebody needs.

## Consequences

- The proxy sees keys and content in plaintext while relaying them; the README says so.
- It has to learn approved targets from the core, over an interface that reveals nothing else.
