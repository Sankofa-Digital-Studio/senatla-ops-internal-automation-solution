#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 2 ]]; then
  echo "usage: $0 OUTPUT.dump.cms RECIPIENT_CERT.pem (connection via libpq)" >&2
  exit 2
fi
output=$1
recipient=$2

umask 077
temporary=$(mktemp -- "${output}.partial.XXXXXXXX")
trap 'rm -f -- "$temporary"' EXIT
export PGOPTIONS="${PGOPTIONS:+$PGOPTIONS }-c default_transaction_read_only=on"
# Preserve schema, rows, owners, grants and the migration ledger in one DB snapshot.
pg_dump --format=custom --lock-wait-timeout=5s |
  openssl cms -encrypt -binary -stream -outform DER -aes-256-gcm \
    -recip "$recipient" -out "$temporary"
# Publish atomically without replacing an earlier backup.
ln -T -- "$temporary" "$output"
printf 'Encrypted artifact SHA-256: '
sha256sum -- "$output"
