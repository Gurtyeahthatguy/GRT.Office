#!/usr/bin/env bash
# Builds one program twice, in two target folders, and fails if the two binaries differ by a byte.
#
#   ./scripts/check-reproducible.sh grt-read [scratch folder]
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROGRAM="${1:?usage: check-reproducible.sh <program> [scratch folder]}"
WORK="${2:-$(mktemp -d)}"
mkdir -p "$WORK"
cd "$HERE/modules/$PROGRAM"

export SOURCE_DATE_EPOCH="${SOURCE_DATE_EPOCH:-$(git log -1 --format=%ct 2>/dev/null || echo 0)}"
npm run --silent sync-core >/dev/null
for n in a b; do
  echo "== $PROGRAM, build $n"
  CARGO_TARGET_DIR="$WORK/$n" node ../../scripts/tauri-build.mjs --no-bundle >"$WORK/$n.log" 2>&1 || { tail -20 "$WORK/$n.log"; exit 1; }
done

A="$WORK/a/release/$PROGRAM"
B="$WORK/b/release/$PROGRAM"
sha256sum "$A" "$B"
if cmp -s "$A" "$B"; then
  echo "The two builds are the same."
else
  echo "The two builds differ; first bytes that differ:" >&2
  cmp -l "$A" "$B" | head -5 >&2
  exit 1
fi
