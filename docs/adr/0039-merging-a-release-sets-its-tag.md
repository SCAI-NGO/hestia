# 0039. Merging a release sets its tag

- **Date:** 2026-12-23
- **Status:** Accepted
- **Decided by:** Chris (2026-12-23)
- **Spec:** none; changes who sets the tags in [0015](0015-versions-and-branches-as-in-kumbukumbu.md)

## Context

A release is an annotated tag, and the tag has the images built. Our work happens in cloud sessions, which may push branches but no tags, so every release ended with commands for Chris to type.

`version.txt` alone cannot tell a release: it also names the version being built, long before that is finished.

## Decision

When a push to `master` changes `version.txt` or `CHANGELOG.md`, `release-tag.yml` sets the tag `v<version.txt>` on that commit if the tag does not exist yet and

- the version is a pre-release, `X.Y.Z-pre.N`, or
- its entry in `CHANGELOG.md` has a date: `## X.Y.Z (YYYY-MM-DD)`, not `(unreleased)`.

It then starts `docker.yml` on that tag. So merging the release pull request is the release.

## Why

- The date in the changelog was part of every release already, and nobody writes it by accident.
- GitHub starts no workflow for a tag pushed with a workflow's own `GITHUB_TOKEN`, but does for a `workflow_dispatch` sent with it. A personal token or a GitHub App would also work, but is one more secret that can write to the repository. Calling `docker.yml` as a reusable workflow would run it on `master` instead of the tag, and every step that asks for the tag would need another way to learn it.
- Asking what is there (does the tag exist?) rather than what changed makes it safe to run again, and leaves tags set by hand alone.

## Consequences

- Whoever may merge into `master` may release. A yes to merging a release pull request is a yes to the release; servers that follow `:prerelease` or `:latest` take it from there.
- After a pre-release `version.txt` keeps its `-pre.N` until the next version.
- The tag names `github-actions[bot]` as its author, and is not signed.
- A release pull request whose commit message contains `[skip ci]` releases nothing.
- Tags can still be set by hand.
- At 1.0.0, when pre-releases are tagged on `development/…` and patches come through `maintenance/…`, the branches this listens to have to be decided again.
