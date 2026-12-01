#!/usr/bin/env bash
set -euo pipefail

directory=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$directory/../.." && pwd)
source "$directory/local-cluster.sh"
cli=${SUPABASE_CLI:-supabase}
snapshot=20261117134629_office_workspace_snapshot.sql
# Optional companion Go executable from the same CLI distribution.
legacy_cli=${SUPABASE_LEGACY_CLI:-}
if [[ $("$cli" --version) != 2.114.0 ]]; then
  echo 'Use Supabase CLI 2.114.0 for this rehearsal.' >&2
  exit 2
fi
cd "$repo"
start_recovery_cluster "${SENATLA_LAB_PORT:-55432}"
psql -X -v ON_ERROR_STOP=1 -f "$directory/supabase-roles.sql" -f "$directory/supabase-fixture.sql"
db_url="postgresql://postgres:$PGPASSWORD@127.0.0.1:$PGPORT/postgres?sslmode=disable"

# Replay the hosted version set from the preserved files before testing the backfill.
baseline="$recovery_dir/baseline"
mkdir -p "$baseline/supabase/migrations"
cp supabase/config.toml "$baseline/supabase/"
for migration in supabase/migrations/*.sql; do
  if [[ ${migration##*/} != "$snapshot" ]]; then
    cp "$migration" "$baseline/supabase/migrations/"
  fi
done
"$cli" --workdir "$baseline" db push --db-url "$db_url" --skip-vault --yes

psql -X -v ON_ERROR_STOP=1 -c "
  insert into public.organizations (name, slug)
  values ('Recovery fixture', 'senatla-recovery-fixture');"
psql -X -v ON_ERROR_STOP=1 -f "$directory/restore-verification.sql"
openssl req -x509 -newkey rsa:3072 -nodes -days 1 -subj '/CN=Senatla Synthetic Recovery Lab' \
  -keyout "$recovery_dir/key.pem" -out "$recovery_dir/cert.pem"
"$directory/backup.sh" "$recovery_dir/baseline.dump.cms" "$recovery_dir/cert.pem"
"$directory/restore.sh" "$recovery_dir/baseline.dump.cms" \
  "$recovery_dir/cert.pem" "$recovery_dir/key.pem" \
  "$directory/supabase-roles.sql" "$directory/restore-verification.sql"

if [[ -n $legacy_cli ]]; then
  if legacy_result=$("$legacy_cli" db push --db-url "$db_url" --include-all --dry-run 2>&1); then
    echo 'Expected the legacy Go migration ordering error.' >&2
    exit 1
  fi
  printf '%s\n' "$legacy_result"
  grep -Fq 'Remote migration versions not found in local migrations directory' <<< "$legacy_result"
  grep -Fq '20260627' <<< "$legacy_result"
fi

dry_run=$("$cli" --output-format json db push --db-url "$db_url" --skip-vault --include-all --dry-run --yes)
printf '%s\n' "$dry_run"
if ! python3 -c 'import json, sys
plan = json.load(sys.stdin)
sys.exit(not (plan["dryRun"] and plan["migrations"] == [sys.argv[1]]))' "$snapshot" <<< "$dry_run"; then
  echo 'Expected the Office snapshot as the only pending migration.' >&2
  exit 1
fi
"$cli" db push --db-url "$db_url" --skip-vault --include-all --yes

export PGOPTIONS='-c search_path=public,extensions'
psql -X -v ON_ERROR_STOP=1 -c 'create extension pgtap with schema extensions;'
for contract in supabase/tests/*.sql; do
  output="$recovery_dir/${contract##*/}.tap"
  psql -X -qAt -v ON_ERROR_STOP=1 -f "$contract" > "$output"
  prove "$output"
done
final_plan=$("$cli" --output-format json db push --db-url "$db_url" --skip-vault --include-all --dry-run --yes)
printf '%s\n' "$final_plan"
python3 -c 'import json, sys
plan = json.load(sys.stdin)
sys.exit(not (plan["dryRun"] and plan["upToDate"] and not plan["migrations"]))' <<< "$final_plan"
