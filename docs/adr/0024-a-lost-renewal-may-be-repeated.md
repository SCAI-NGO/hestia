# 0024. Let a lost renewal be repeated for a minute

- **Date:** 2026-12-23
- **Status:** Accepted
- **Decided by:** Chris, with the plan for the sync backend
- **Spec:** [design](../hestia-v1-design.md), section 8

## Context

A refresh token works once, and a second use ends the grant: one of the two users might be a thief. But the second use is far more often the same device, whose answer got lost because a tab was closed or a phone lost its network. The person was then signed out for nothing.

## Decision

A used refresh token may be used again within 60 seconds of its first use, as long as nobody has used its successor. It gets a new successor, and the lost one is void: if that turns up after all, the grant ends. In every other case a second use ends the grant, as before.

## Why

- A lost answer is repaired at the next request, without the person noticing.
- A thief who has the token gains one minute, and is noticed as soon as the real device uses the token it got. No longer, since the minute counts from the first use.
- Sending the same successor again would mean keeping it readable; the server keeps only hashes.

## Consequences

- Two uses at the very same moment both get an answer, and only the later one is good. The SDK takes turns, so that this does not happen between tabs.
- A device that was away for more than a minute after a lost answer has to connect again.
