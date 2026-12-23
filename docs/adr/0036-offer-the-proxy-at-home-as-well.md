# 0036. Offer the proxy at home as well

- **Date:** 2026-12-23
- **Status:** Accepted; in part superseded by [0055](0055-the-app-names-the-route-for-each-call.md)
- **Decided by:** the maintainer: people with a home link are offered their own computer as the safe option. The rules below are calls made while building.
- **Spec:** [home link design](../superpowers/specs/2026-12-23-home-link-design.md), sections 8 and 9

## Context

[Hestia's proxy](0035-a-proxy-with-a-program-of-its-own.md) sees what it relays. Whoever has linked a computer at home already has an encrypted way there, and that computer can make the same calls.

## Decision

The program at home is a proxy too, over the home link, with the same rules from `apps/net`. Addresses are approved in its own pages, apart from those approved for Hestia.

- **The first home an app is linked with makes the calls from then on.** The app's vault remembers this for all devices, and only the person's choice changes it.
- **Nothing ever falls back to Hestia's proxy.** If the home is away or no longer linked, the call fails and says why.
- The program at home refuses every address in the home: private ones, the computer's own, and the home's whole IPv6 network.

## Why

- **Encrypted choice:** a server that could change it could turn the traffic towards itself. Each device also remembers the last choice it saw, and refuses an older one.
- **Asked at every call,** one small request more, so that another device's choice holds at once. A device that trusted its memory would go on sending to Hestia.
- **Separate approvals:** what may leave from the home is decided at home, not by a server.
- **Weighed: falling back when the home is away.** More comfortable, and it would show keys to the server at a moment nobody watches.

## Consequences

- New addresses can be approved only where the pages at home can be reached.
- The provider sees the home's address instead of the server's.
- **A brand-new device cannot notice** if the server hides the choice from it, and would then use Hestia's proxy, if the app asked for the scope `proxy` and the address is approved there too.
- A router that answers on the home's public IPv4 address looks like the internet. It is reached only if the person approves that address, or any.
- Withdrawing an address cuts the app's connection for a moment, together with what was running.
