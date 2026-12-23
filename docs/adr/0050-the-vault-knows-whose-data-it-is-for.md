# 0050. Bind the key on a device to the space it was made for

- **Date:** 2026-12-23
- **Status:** Accepted
- **Decided by:** the project's coordinator, on the audit's recommendation; for the maintainer to confirm. It is a pull request of its own, so that it can be turned down alone.
- **Spec:** [audit report](../audits/2026-12-23-people.md); completes [0026](0026-key-protection-belongs-to-the-sdk.md) and [0040](0040-tell-an-app-whose-space-it-is.md)

## Context

If a second person signed in to an app in a browser where the first one's vault was unlocked, the SDK took their empty space for a new server. It wrote there with the first one's key and marked the space as belonging to that vault. The second person could make no vault of their own any more. 0040 gave apps the means to notice; neither of our own example apps did.

## Decision

- `hestia-vault` keeps the name of the space with the wrapped key, from `create`, `join` and `restore` on. It asks after each unlocking and each sign-in, before anything goes to the server. If the name differs, it throws `other_vault` and has sent nothing.
- `moveHere(proof)` binds the vault to the space the person is signed in to now. It wants the passphrase or the passkey, and refuses where there is data of another vault.
- A vault from before this is bound when it is used next.

## Why

- The SDK guards the key, with no way around it (0026). Whose data a key is for belongs to that, and an app that forgets the check does harm nobody sees.
- **Weighed: leaving it to the apps.** Chatsuki would do it, the next app might not.
- **Weighed: going on silently after a server was set up anew,** as before. Nothing tells that case from another person: both are an empty space with a new name. Only the person knows, so the app has to ask.
- **Weighed: one vault per space in the same browser.** Two people could then share a browser. It needs a larger change, and one browser profile per person does it today.

## Consequences

- Whoever sets up their server anew, or goes to another one, has to say so once on each device: apps offer `moveHere` after `other_vault`. A server restored from a backup keeps its names, and nobody notices anything.
- What an app keeps on the device itself, such as a queue or a cache, still needs the app's own look at `space()`.
- The second person in a browser has to remove the first one's vault or use a profile of their own.
- The name lies readable on the device, as it already did beside the tokens.
- The check and the request that follows are two steps. If somebody else finishes signing in through another tab in the moment between them, one request can still go wrong.
