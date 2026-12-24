# Hestia: notes for Claude

A small self-hosted, content-blind backend for web apps: TypeScript on Bun, SQLite and the file system. `README.md` describes the product; `docs/hestia-v1-design.md` is the approved design and **wins in any conflict**, then `docs/hestia-project-spec.md`, then `docs/hestia-stage-a-analysis.md`.

## Rules that don't bend

- **The design is approved: don't reopen it.** If something contradicts itself or cannot work, stop and tell the maintainer.
- **Synthetic data only.** No real user data before the security audit has passed (Gate 2).
- **Hestia stays blind and neutral.** The server never encrypts, merges or sees a key. The SDK encrypts everything and guards the key, with no way around it (`docs/adr/0026`); merging belongs to apps. What changes there changes `docs/client-security.md`, `docs/plaintext-declaration.md` and `docs/threat-model.md` too. No logic for one particular app, nothing about chats or AI.
- **No cryptographic protocols of our own.** Maintained, reviewed libraries, versions pinned.
- **Never log** bodies, credentials, paths or query strings of proxied or linked traffic, nor tokens anywhere.
- **The organisation, space and domain come from the token,** never from the request.
- **Licences by folder:** `apps/`, `tools/`, `e2e/` AGPL-3.0-only; `packages/`, `examples/`, `spikes/` Apache-2.0. SPDX header in every source file, `LICENSE` in every package (`pnpm licences`).
- **Reuse from Chatsundere** (`symphonic-navigator/chatsundere`, read-only, commit `3c9a55b`): only `packages/crypto` may enter `packages/` or `examples/`, from commit `0fab153` on, where it is dual-licensed with Apache-2.0. Its AGPL services may feed `apps/` only. Ask if unsure.

## Working with the maintainer

- Talk in **German**; everything in the repository is **British English**.
- Short replies, the result first, at most one question, last. Decisions with their reasons.
- **Say plainly what is not tested.**
- Merges, tags, deployments and deletions only on an explicit yes. Merge only when every check is green.

## Building

- Test first: a failing test before the code. Where section 15 of the design names a source, port its tests before its code.
- Cut before adding. No abstraction for needs that may never come. Validate at the boundaries.
- Comments say why, not what.
- `README.md` stays current with every change; what users notice goes into `CHANGELOG.md`.
- A lasting decision gets a record in `docs/adr/`, in the same pull request. A changed decision is a new record.
- Specs in `docs/superpowers/specs/`, plans in `docs/superpowers/plans/`, spike results in `docs/spikes/`.
- **Interfaces look like Kumbukumbu's** web app: its colour tokens, IBM Plex, its components' shapes. Its languages and colour schemes are in `apps/ui`; a new text goes into all twelve languages (`docs/adr/0046`).

```sh
pnpm install
pnpm check          # all of the below, as CI
pnpm lint           # Biome; pnpm format fixes
pnpm licences
pnpm typecheck
pnpm build          # Hestia's own pages and the example app, each into its dist/
pnpm test
```

More checks, not part of `pnpm check`:

- `pnpm e2e` builds, then walks the whole way in Chromium, Firefox and WebKit (`e2e/`, a job of its own in `ci.yml`). It needs Playwright's browsers; the README says how to get them. Run it after changes to the pages, the SDK, the example app or OAuth. `@playwright/test` and the image in `ci.yml` move together.
- `pnpm -s probe all --throwaway --json` tries every function of the server and measures it, in about a minute (`tools/probe/README.md`). Run it after a change to `apps/core`; a new endpoint gets its check in `tools/probe/src/checks.ts`.
- `tools/compose-check.sh` starts the whole stack in Docker and checks it, as `docker.yml` does; `tools/traefik-check.sh` does it for `compose.traefik.yaml`. After changes to the Dockerfile, the compose files or the server's limits.
- `tools/sidecar-check.sh` runs Hestia and the program at home together, from the images as they are. After changes to `apps/sidecar`, `apps/link` or their Dockerfiles.
- `tools/package-check.sh` packs `hestia-client` and uses it in an empty project.

A new route under `/api/v1` needs a line in `apps/core/src/isolation.test.ts`, which tries it as a stranger.

Bun is pinned exactly (`mise.toml`, the Dockerfiles, `@types/bun`, `ci.yml`); move it on purpose, everywhere at once.

## Git and releases

- A branch per change, a pull request, squash merge. Commit messages imperative and free-form, no Conventional Commits prefix.
- Until 1.0.0 pull requests target `master`. From 1.0.0 on, the branch model of `docs/adr/0015` applies.
- Releasing, only when asked: a pull request "Release vX.Y.Z" sets `version.txt` and dates the entry in `CHANGELOG.md` (`## X.Y.Z (YYYY-MM-DD)`); a pre-release only sets `version.txt` to `X.Y.Z-pre.N`. **Merging it is the release:** `release-tag.yml` sets the tag and has the images built (`docs/adr/0060`), so it needs the maintainer's yes to the release, not only to the merge. Its title must not contain `[skip ci]`.
