# 0037. Make no calls over IPv6 at home where the home's own network is unknown

- **Date:** 2026-12-23
- **Status:** Accepted
- **Decided by:** Claude, in the audit of the home link; for the maintainer to confirm
- **Spec:** [home link](../superpowers/specs/2026-12-23-home-link-design.md), section 9. Adds to [0036](0036-offer-the-proxy-at-home-as-well.md)

## Context

The program at home calls addresses on the internet for apps, and must never reach other devices at home. With IPv4 those have private addresses, which are blocked. With IPv6 each of them has a public address, so the program blocks everything that begins like its own. In a container it usually has no public address, only a private one that is translated on the way out. Then nothing tells it which addresses belong to the home.

## Decision

A program that has no public IPv6 address of its own treats every IPv6 address as near and calls none. If a name has IPv4 addresses as well, it uses those. A name that also leads to a private address stays refused as a whole.

## Alternatives

- **Rely on the certificate:** a device at home would need a publicly valid one for the name that was asked for. Few have that, but some do, and the promise is that nothing at home is reached.
- **Ask Hestia for the home's address:** the server would then decide what is protected from it.
- **A setting for the home's prefix:** providers change it overnight, and nobody would keep it up to date.

## Consequences

- In a container, an address that exists on IPv6 only cannot be called. In the host's network it can.
- The rule needs a list of the network cards each time, as before.
