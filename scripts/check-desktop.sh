#!/usr/bin/env bash
# The desktop entry inside a .deb names its program and puts it in the Office group of the menus; one that lists the
# files it opens also takes the file.
set -euo pipefail

DEB="${1:-}"
if [[ -z "$DEB" || ! -f "$DEB" ]]; then
  echo "Usage: $0 <package.deb>" >&2
  exit 2
fi

work="$(mktemp -d)"
trap 'rm -rf "${work:?}"' EXIT
dpkg-deb -x "$DEB" "$work"
entries=("$work"/usr/share/applications/*.desktop)
if [[ ! -f "${entries[0]}" ]]; then
  echo "FAIL: no desktop entry in $DEB"
  exit 1
fi

failed=0
for entry in "${entries[@]}"; do
  categories="$(sed -n 's/^Categories=//p' "$entry")"
  name="$(sed -n 's/^Name=//p' "$entry")"
  if [[ ";$categories" != *";Office;"* ]]; then
    echo "FAIL: $(basename "$entry") has Categories=$categories, not Office"
    failed=1
  elif [[ -z "$name" ]]; then
    echo "FAIL: $(basename "$entry") has no Name"
    failed=1
  elif grep -q '^MimeType=' "$entry" && ! grep -q '^Exec=.* %f$' "$entry"; then
    echo "FAIL: $(basename "$entry") lists files it opens and does not take one"
    failed=1
  else
    echo "OK: $name, Categories=$categories"
  fi
done
exit "$failed"
