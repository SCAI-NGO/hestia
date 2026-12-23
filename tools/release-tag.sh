#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
#
# Sets the version tag if the commit checked out is a release, and says so on stdout as `tag=vX.Y.Z`; says nothing if it
# is none. .github/workflows/release-tag.yml runs it on master (docs/adr/0060). It pushes: don't run it to try it out.
#
# A release is a version in version.txt that has no tag yet and is either a pre-release (X.Y.Z-pre.N) or has a dated
# entry in CHANGELOG.md. The date is what tells a release from the version being built, which version.txt names as well.
set -euo pipefail

version=$(tr -d '[:space:]' < version.txt)
if [[ ! $version =~ ^[0-9]+\.[0-9]+\.[0-9]+(-pre\.[0-9]+)?$ ]]; then
  echo "version.txt says \"$version\", which is neither X.Y.Z nor X.Y.Z-pre.N." >&2
  exit 1
fi
tag=v$version

# The commit behind an annotated tag is listed last, as ^{}.
tagged=$(git ls-remote origin "refs/tags/$tag" "refs/tags/$tag^{}" | tail -1 | cut -f1)
if [[ -n $tagged ]]; then
  if [[ $tagged == "$(git rev-parse HEAD)" ]]; then
    echo "$tag is on this commit already." >&2
    # So that running a failed job again still gets the images built.
    echo "tag=$tag"
  else
    echo "$tag is released already; this commit is no release." >&2
  fi
  exit 0
fi

if [[ $version != *-pre.* ]] && ! grep -qE "^## ${version//./\\.} \([0-9]{4}-[0-9]{2}-[0-9]{2}\)" CHANGELOG.md; then
  echo "$version has no dated entry in CHANGELOG.md; this commit is no release." >&2
  exit 0
fi

git -c user.name='github-actions[bot]' -c user.email='41898282+github-actions[bot]@users.noreply.github.com' \
  tag -a "$tag" -m "Hestia $version"
git push --quiet origin "refs/tags/$tag"
echo "Set $tag." >&2
echo "tag=$tag"
