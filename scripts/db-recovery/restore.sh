#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 5 ]]; then
  echo "usage: $0 INPUT.dump.cms CERT.pem KEY.pem ROLES.sql VERIFY.sql" >&2
  exit 2
fi
directory=$(cd "$(dirname "$0")" && pwd)
source "$directory/local-cluster.sh"
archive=$1
recipient=$2
key=$3
roles=$4
verification=$5

# Verify the complete encrypted stream before opening the restore transaction.
openssl cms -decrypt -binary -inform DER -in "$archive" -recip "$recipient" -inkey "$key" > /dev/null
start_recovery_cluster "${SENATLA_RESTORE_PORT:-55434}"
psql -X -v ON_ERROR_STOP=1 -f "$roles"
createdb --template=template0 senatla_restore
export PGDATABASE=senatla_restore
openssl cms -decrypt -binary -inform DER -in "$archive" -recip "$recipient" -inkey "$key" |
  pg_restore --exit-on-error --single-transaction --dbname=senatla_restore
export PGOPTIONS='-c search_path=public,extensions'
psql -X -v ON_ERROR_STOP=1 -f "$verification"
