# 0042. Let the app name the route for each call to the internet

- **Date:** 2026-12-24
- **Status:** Accepted. Supersedes the stored choice in [0036](0036-offer-the-proxy-at-home-as-well.md); the rest of that record stands.
- **Decided by:** the maintainer: each call names Hestia or a certain home, so that the app has the greatest freedom. That the stored choice goes, instead of staying beside it, is a call made while building.

## Context

An app linked with a home sent all its calls there, by a choice the SDK kept for the whole app. An app that talks to several providers wants to decide call by call: one through the home, another through a second home, a harmless one through Hestia.

## Decision

`hestia.proxy.via(id)` gives a `fetch` and an `ask` for one route: `hestia`, or the ID of a linked home. `hestia.proxy.routes()` lists the routes and says which one can read along.

- **There is no default.** The choice the SDK stored, its memory on each device, `proxy.use`, `proxy.fetch` and `proxy.ask` are gone.
- **A named route is used or the call fails.** It never goes by another one.

## Why

- **A bound `fetch`** instead of an option for each call: libraries take a `fetch` and know nothing of further options.
- **Weighed: a stored choice for calls that name nothing.** Two ways to say the same, and a call that forgot its route would go somewhere nobody meant. No app used it yet.
- **Less to attack:** without a stored choice there is none a server could hide or roll back.

## Consequences

- An app that lets people choose keeps the choice itself, encrypted, and asks again if it or the home is missing. The [checklist](../client-security.md) says so; the SDK cannot enforce it.
- A new link changes nothing for calls that name Hestia. The app has to offer the home.
- Calls through Hestia no longer need the vault to be open, since nothing is read from it. Calls through a home do: the key is in there.
