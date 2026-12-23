# 0042. End the accesses of a suspended person for good

- **Date:** 2026-12-23
- **Status:** Accepted
- **Decided by:** the maintainer, on the proposal of the security audit of the server for several people
- **Spec:** [audit report](../audits/2026-12-23-people.md); changes section 5 of [people](../superpowers/specs/2026-12-23-people-design.md), completes [0039](0039-people-share-a-server.md)

## Context

Suspending somebody shut out all their browsers and apps, and reinstating them let all of these in again. One reason to suspend is that somebody else has the person's device or password. That one was back at the moment of reinstating. A new sign-in link does not close the gap: it can only be made after reinstating, and works only once the person uses it.

## Decision

Suspending ends every sign-in and every app's access of that person, and takes back which addresses their apps may reach through the proxy. Reinstating brings back the account and the data. The person signs in and connects their apps again.

## Why

- `hestia-client` forgets its tokens as soon as the server refuses to renew them. So an app that was open during the suspension had to be connected again anyway. What came back were the accesses of devices that were off, and of whoever kept a copy of a token.
- Suspending is for whoever must be out at once, so it should hold against the worst case.
- **Weighed: a choice when suspending or reinstating.** One more question, whose wrong answer nobody notices.
- **Weighed: sign-in links for suspended people.** They would have to reinstate as well, and then mean two things.

## Consequences

- A suspension by mistake costs the person a sign-in on each device. The data and the apps' keys stay.
- Somebody who knows the password can still sign in after reinstating. If it may be known, make a new sign-in link as well.
- Home links stay, as they do with a new sign-in link: the program at home would have to be set up again. They are listed on the person's page, where they can be removed.
- Removing is as before: running accesses go on reading for 30 days.
