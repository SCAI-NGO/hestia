# 0038. Ask for two secrets in a session at home

- **Date:** 2026-12-23
- **Status:** Accepted
- **Decided by:** Claude, in the audit of the home link; for the maintainer to confirm
- **Spec:** [home link](../superpowers/specs/2026-12-23-home-link-design.md), section 7. Takes back one consequence of [0031](0031-the-pages-at-home-over-https.md)

## Context

Browsers send a cookie to every port of a computer. The program at home often shares its computer with the very services it is made for, each with pages at a port of its own. Any of them that was opened in the same browser got the session's cookie and could use it: add services, link an app, allow addresses.

## Decision

Signing in gives the browser a cookie that scripts cannot read, and the page a second secret, which it sends as a header. A session needs both. The page keeps the second one in `localStorage`, which browsers separate by port.

## Alternatives

- **The second secret alone:** a mistake in the page could then give the whole session away.
- **`sessionStorage`:** every new tab would ask for the password. The cookie ends with the browser anyway, and the second secret is worth nothing without it.
- **A name of its own for the pages:** needs a setup in the home network that most people cannot make.

## Consequences

- A program at another port sees the cookie and can do nothing with it.
- A program that later takes over the very same port, or a tunnel that ends there, gets both while the session lasts.
- Scripts that use these pages, such as `tools/sidecar-check.sh`, have to send the header.
