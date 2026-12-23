# 0033. Ending access also signs the person out of Hestia

- **Date:** 2026-12-23
- **Status:** Accepted
- **Decided by:** the security audit before 0.1.0-pre.1
- **Spec:** [audit report](../audits/2026-12-23-before-0.1.0-pre.1.md); completes [0026](0026-the-sdk-guards-the-key.md) and [0027](0027-one-vault-with-numbered-keys.md)

## Context

A browser that connects an app is signed in to Hestia's own page as well, for up to 30 days. Whoever ended the access of a lost device ended the app's tokens only. With the cookie that was left, the device could open the approval page and let the app in again, without any password.

## Decision

- "End all others" (`POST /api/v1/connections/end-others`) also ends every sign-in of that person to Hestia.
- Removing an app on Hestia's page ends every sign-in but the one that does it.

## Why

- Someone presses this button when a device is in the wrong hands. It has to work without a second step nobody would think of.
- The server cannot tell which browser an app asks from: the API sees a token, never the cookie. So the first of the two spares none.
- **Weighed: a separate "sign out everywhere".** It would be missing exactly when it is needed.
- **Weighed: asking for the password at every approval.** It protects too, but costs something every time, and invites people to type the password wherever they are asked.

## Consequences

- After "end all others" people type their password the next time they let an app in, on every device. Apps that stay connected notice nothing.
- An app that has been let in can sign its person out of Hestia. It gains nothing by it, and removing that app ends it.
- Apps on **other** domains keep their access on the lost device. Each has to end the others itself, or be removed on Hestia's page.
