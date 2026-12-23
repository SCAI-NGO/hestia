# 0030. Answer with metrics on a port of their own, and test through the front door

- **Date:** 2026-12-23
- **Status:** Accepted
- **Decided by:** Chris asked for the tool and for Prometheus metrics; the way was settled while building
- **Spec:** [design](../hestia-v1-design.md), section 12: "Metrics are local and off by default"

## Context

Chris wants a command line tool that signs in to any Hestia, checks every function and measures it, and that an agent can run without a browser. While it runs, Prometheus should be able to show how the server is doing. Hestia has one public address, and its sign-in needs a page and a person.

## Decision

- Metrics are served by a listener of their own, only if `HESTIA_METRICS_LISTEN` names an address and a port. The public address answers `/metrics` with 404, whatever is set.
- They hold the route as the code has it (`/api/v1/envelopes/:label`), the method, the status and durations, and a few numbers about the process. No organisation, person, app, origin, ID or address.
- `tools/probe` signs in with the person's own name and password, over the endpoints Hestia's pages use, and approves itself there. The server has no way in for it.
- After `login`, it keeps only an app's access to a domain of its own, `hestia.probe`, and no password.

## Why

- A path on the public address, with a password or a rule in the proxy, is open as soon as one of three proxies is set up wrongly. A port nobody publishes is not.
- Address and port in one setting means that nobody opens it to a network by leaving something out.
- A special token or a test account for tools would be a second door that everybody's server has, for the few who test. The front door is also what most needs testing.
- Rejected: `prom-client`, which its authors no longer maintain. One histogram in Prometheus' text format is less code than the wiring for its successor.

## Consequences

- Whoever knows the password can do everything a person can do in the browser, as before. An agent should be given the access of `login`, which can only reach made-up data in `hestia.probe` and can be removed on Hestia's page.
- Whoever can reach the port sees how much the server is used and when, and its version. In Docker that includes every container on the same network, behind Traefik too.
- The checks that need the password (isolation between apps, removing an app, signing out) are skipped without it, and the tool says so.
- The time of a download or of the live signal is counted until the answer begins, not until it ends.
