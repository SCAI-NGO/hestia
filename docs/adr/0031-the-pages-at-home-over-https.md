# 0031. Reach the sidecar's interface over HTTPS in the home network

- **Date:** 2026-12-23
- **Status:** Accepted
- **Decided by:** Chris
- **Spec:** [home link](../superpowers/specs/2026-12-23-home-link-design.md), sections 6, 7 and 12. Fills a gap in the [design](../hestia-v1-design.md), section 9.1

## Context

Many people run Ollama on a machine without a screen. If the sidecar's pages answered on that machine only, they would need an SSH tunnel for every change. But a password sent through the home network without encryption can be read by every device there.

## Decision

The pages answer the network over HTTPS on port 7443, with a certificate the sidecar makes itself. Its fingerprint stands in the log, next to the setup code that is needed to choose the password. One's own certificate can be used instead. Without HTTPS, port 7480 answers only to the names `localhost` and `127.0.0.1`.

`HESTIA_SIDECAR_PLAIN_HTTP=true` lifts that. Every page then shows a red warning sign, which leads to what is open, why it matters and how to close it.

## Alternatives

- **This computer only:** the safest, and too cumbersome for the people it is made for.
- **Plain HTTP in the network:** no warning in the browser, and a password anybody can read.
- **A certificate from Let's Encrypt:** needs a domain, which most homes do not have. Whoever has one can give its certificate to the sidecar.

## Consequences

- The browser warns at the first visit. Whoever clicks through without comparing the fingerprint would not notice somebody in between.
- Cookies do not keep ports apart: another program on the same computer that is opened in the same browser gets the session's cookie. It is good for twelve hours after the last visit at most.
- The certificate made here ends after 825 days, the most Apple's systems accept, and is renewed 30 days before.
