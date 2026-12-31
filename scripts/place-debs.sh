#!/usr/bin/env bash
# Puts the .deb packages built and tried on this machine in a draft release, in place of the workflow's own, and
# writes SHA256SUMS again. The release stays a draft: a person reads it and publishes it.
#
#   ./scripts/place-debs.sh v1.0.0 <folder of the packages>
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TAG="${1:?usage: place-debs.sh <tag> <folder>}"
FROM="$(cd "${2:?usage: place-debs.sh <tag> <folder>}" && pwd)"
VERSION="${TAG#v}"
PROGRAMS=(read graphs slides paper dates notes grid tables)
cd "$HERE"

[[ "$(gh release view "$TAG" --json isDraft --jq .isDraft)" == true ]] || { echo "Release $TAG is not a draft." >&2; exit 1; }
(cd "$FROM" && sha256sum --quiet -c SHA256SUMS)
for program in "${PROGRAMS[@]}"; do
  deb="$FROM/grt-$program-$VERSION-linux-x86_64.deb"
  [[ "$(dpkg-deb -f "$deb" Package Version | tr '\n' ' ')" == "Package: grt-$program Version: $VERSION " ]] \
    || { echo "$deb is not grt-$program $VERSION." >&2; exit 1; }
done

# On disk beside the build, since /tmp may be too small for every package.
mkdir -p "$HERE/target"
OUT="$(mktemp -d "$HERE/target/release-XXXXXX")"
trap 'rm -rf "$OUT"' EXIT
mkdir "$OUT/draft" "$OUT/after"
gh release download "$TAG" --dir "$OUT/draft"
cd "$OUT/draft"
rm -f SHA256SUMS.sig
sha256sum --quiet -c SHA256SUMS

placed=()
for program in "${PROGRAMS[@]}"; do
  name="grt-$program-$VERSION-linux-x86_64.deb"
  [[ -f "$name" ]] || { echo "The draft has no $name." >&2; exit 1; }
  cp "$FROM/$name" "$name"
  placed+=("$OUT/draft/$name")
done
rm SHA256SUMS
sha256sum * > ../SHA256SUMS
mv ../SHA256SUMS SHA256SUMS
cd "$HERE"
gh release upload "$TAG" "${placed[@]}" "$OUT/draft/SHA256SUMS" --clobber

# What GitHub now holds, taken down again.
gh release download "$TAG" --dir "$OUT/after"
diff -r "$OUT/draft" "$OUT/after"
(cd "$OUT/after" && sha256sum --quiet -c SHA256SUMS)
echo "Release $TAG holds the eight .deb packages of $FROM and is still a draft."
