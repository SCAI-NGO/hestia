# 0027. Number the keys of a vault, and change them when devices are signed out

- **Date:** 2026-12-23
- **Status:** Accepted
- **Decided by:** Chris (one action for a lost device); the format by the build, for the audit to confirm
- **Spec:** [format](../../packages/vault/README.md)

## Context

Whoever loses a device must be able to shut it out. Ending its access is not enough: with the key it could still read whatever it gets hold of. Encrypting everything again would take hours on a phone and would have to survive being interrupted.

## Decision

- A vault has keys numbered from 1. The newest encrypts, the older ones only read. Each body names its number.
- IDs always come from key 1, so records keep their place.
- "Sign out all others" ends every other access to the same data on the server first, then adds a key and removes the recovery key and open codes. A marker on the server, authenticated with the newest key, tells devices which number counts.
- Others come back by a code or the new recovery key.

## Why

- It takes a second and cannot stop half way in a harmful state: first the access ends, then the key changes.
- What the lost device could read it may have copied long ago. Encrypting that again protects nothing.
- **Weighed: removing a single device.** The server lets apps in, not devices, and nobody could tell the entries apart. "All but this one" needs no choice in a bad moment.

## Consequences

- The number of keys grows by 32 bytes and a tag with each change. That is nothing.
- A lost device that also breaks into the server can still read old bodies. The documentation says so.
- A device that was merely away has to be let in again as well.
