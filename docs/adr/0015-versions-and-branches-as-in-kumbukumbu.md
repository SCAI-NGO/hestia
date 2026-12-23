# 0015. Versions and branches as in Kumbukumbu

- **Date:** 2026-12-22
- **Status:** Accepted; in part superseded by [0060](0060-merging-a-release-sets-its-tag.md)
- **Decided by:** Chris (2026-12-22)
- **Spec:** Kumbukumbu's ADR 0163

## Context

Chris wants the versioning and CI of our sibling repositories, with Kumbukumbu as the reference. Its branch model protects a `master` that people install from; before 1.0.0 it worked on `master` directly.

## Decision

- `version.txt` names the version being built; Hestia starts at 0.1.0. Annotated tags `vX.Y.Z`, pre-releases `vX.Y.Z-pre.N`. `package.json` versions stay 0.0.0 until a package is published.
- **Until 1.0.0**, every pull request goes to `master`, squash-merged.
- **From 1.0.0 on**, `master` holds released, audited code and equals `maintenance/X.Y`; the next version is built on `development/X.Y.Z`, fixes of a released one on `fixes/X.Y.Z`. Merge commits between these, squash for topics. Every fix goes forward the same day.
- CI lints, checks licences and types, and tests on every pull request. Every pull request also builds the image and starts it.
- Moving image tags follow the highest version, not the newest tag. Images are pushed only when the repository variable `PUBLISH_IMAGES` is `true`; it is not set.

## Why

- One set of habits across our repositories.
- The model with four kinds of branches pays off once there is a released version to protect, not before.
- The design has people build from source, and whether we publish images too is still open (project spec, section 13). The switch keeps that a decision, not a side effect of the first merge.

## Consequences

- Chris sets the tags; cloud sessions cannot push them.
- At 1.0.0: cut the branches, protect them on GitHub, and give `dependabot.yml` its `target-branch`.
- A pull request that changes only docs or spikes runs no CI.
