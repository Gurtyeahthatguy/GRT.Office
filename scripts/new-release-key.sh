#!/usr/bin/env bash
# Makes the key that signs the suite's releases, once: the private half outside the repository, under a passphrase
# openssl asks for, and the public half in release-key.pem.
#
#   ./scripts/new-release-key.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
KEY="${GRT_SUITE_KEY:-$HOME/.config/grt/suite-release.pem}"
PUBLIC="$HERE/release-key.pem"

[[ ! -e "$KEY" ]] || { echo "There is already a key at $KEY; a new one would leave the old releases without a way to check them." >&2; exit 1; }
[[ ! -e "$PUBLIC" ]] || { echo "There is already a public key at $PUBLIC, and its private half is not at $KEY." >&2; exit 1; }

umask 077
mkdir -p "$(dirname "$KEY")"
echo "Choose a passphrase for the key, then type it twice more: again to confirm it, and to read out the public half."
openssl genpkey -algorithm ed25519 -aes-256-cbc -out "$KEY.part"
openssl pkey -in "$KEY.part" -pubout -out "$PUBLIC.part"
mv -n "$KEY.part" "$KEY"
chmod 644 "$PUBLIC.part"
mv -n "$PUBLIC.part" "$PUBLIC"

echo
echo "Private key: $KEY (keep a copy off this machine)"
echo "Public key:  $PUBLIC (commit it)"
echo "Its SHA-256, for INSTALL.md: $(openssl pkey -pubin -in "$PUBLIC" -outform DER | sha256sum | cut -d' ' -f1)"
