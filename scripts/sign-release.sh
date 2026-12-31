#!/usr/bin/env bash
# Signs a published release: takes its files down, checks each against SHA256SUMS, signs SHA256SUMS with the key kept
# on this machine and attaches the signature. GitHub never holds the key, so the release workflow cannot do it.
#
#   ./scripts/sign-release.sh v1.0.0
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TAG="${1:?usage: sign-release.sh <tag>}"
KEY="${GRT_SUITE_KEY:-$HOME/.config/grt/suite-release.pem}"
PUBLIC="$HERE/release-key.pem"
cd "$HERE"

[[ -f "$KEY" ]] || { echo "No signing key at $KEY: make it with scripts/new-release-key.sh." >&2; exit 2; }
[[ -f "$PUBLIC" ]] || { echo "No $PUBLIC to check the signature with." >&2; exit 2; }
gh release view "$TAG" >/dev/null || { echo "Release $TAG is not published yet; wait for the release workflow." >&2; exit 1; }

# On disk beside the build, since /tmp may be too small for every package.
mkdir -p "$HERE/target"
OUT="$(mktemp -d "$HERE/target/release-XXXXXX")"
trap 'rm -rf "$OUT"' EXIT
gh release download "$TAG" --dir "$OUT"
cd "$OUT"
rm -f SHA256SUMS.sig
sha256sum --quiet -c SHA256SUMS

# Every file of the release is in the list, and the list names nothing else.
diff <(cut -c67- SHA256SUMS | sort) <(find . -maxdepth 1 -type f ! -name SHA256SUMS -printf '%f\n' | sort) \
  || { echo "SHA256SUMS and the release hold different files." >&2; exit 1; }
for program in read graphs slides paper dates notes grid tables; do
  for end in linux-x86_64.AppImage linux-x86_64.deb linux-x86_64.rpm linux-x86_64.cdx.json windows-x86_64-setup.exe windows-x86_64.exe windows-x86_64.cdx.json; do
    [[ -f "grt-$program-${TAG#v}-$end" ]] || { echo "Missing grt-$program-${TAG#v}-$end." >&2; exit 1; }
  done
done

openssl pkeyutl -sign -inkey "$KEY" -rawin -in SHA256SUMS -out SHA256SUMS.sig
openssl pkeyutl -verify -pubin -inkey "$PUBLIC" -rawin -in SHA256SUMS -sigfile SHA256SUMS.sig
gh release upload "$TAG" SHA256SUMS.sig --clobber
echo "Signed $TAG."
