# 0046. Translate the pages as Kumbukumbu does, and keep the choice in the browser

- **Date:** 2026-12-24
- **Status:** Accepted
- **Decided by:** the maintainer that it is built; how, Claude, for the maintainer to confirm
- **Spec:** [operations and comfort](../superpowers/specs/2026-12-24-operations-design.md)

## Context

The maintainer wants all products level in languages and colours. Kumbukumbu has twelve languages and seventeen colour schemes.

## Decision

- The same languages and schemes, for Hestia's pages and those of the program at home, with `i18next` and the shared parts in `apps/ui`. English is part of the page; another language is loaded when it is used.
- **The server stays English.** It answers with codes, and the pages have the words for each.
- **Language and colours are kept in the browser only,** chosen at the foot of every page, also before signing in.
- Tests hold every translation to the English one: nothing missing, nothing unknown, the same placeholders, the right plural forms, and no words written straight into a page.

## Why

- **Not in the account:** the page for signing in and an invitation come before there is one, and the server need not know which language somebody reads.
- **Weighed: translate on the server.** Every message would need the reader's language, and logs would come in twelve.

## Consequences

- Each new text is needed in twelve languages, or the tests fail.
- The command line, the logs, `hestia-client` and the examples speak English.
- The translations were made by an AI. Until a native speaker has read them, that is said openly.
