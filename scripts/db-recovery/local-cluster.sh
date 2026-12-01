# Sourced by the rehearsal scripts. All mutation commands target this cluster.
start_recovery_cluster() {
  local port=$1
  [[ $port =~ ^[0-9]{4,5}$ ]] || { echo 'Invalid local port.' >&2; return 2; }
  umask 077
  recovery_dir=$(mktemp -d /tmp/senatla-recovery.XXXXXXXX)
  trap stop_recovery_cluster EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  unset PGSERVICE PGSERVICEFILE PGHOSTADDR PGOPTIONS
  export PGHOST=127.0.0.1 PGPORT=$port PGUSER=postgres PGDATABASE=postgres PGSSLMODE=disable
  PGPASSWORD=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
  export PGPASSWORD
  printf '%s\n' "$PGPASSWORD" > "$recovery_dir/password"
  initdb -D "$recovery_dir/data" -U postgres --auth=scram-sha-256 \
    --pwfile="$recovery_dir/password" --locale=C --encoding=UTF8 > "$recovery_dir/init.log"
  rm -- "$recovery_dir/password"
  pg_ctl -D "$recovery_dir/data" -l "$recovery_dir/postgres.log" \
    -o "-c listen_addresses=127.0.0.1 -c unix_socket_directories='' -p $port" -w start ||
    { cat "$recovery_dir/postgres.log" >&2; return 1; }
}

stop_recovery_cluster() {
  if [[ -f $recovery_dir/data/postmaster.pid ]]; then
    pg_ctl -D "$recovery_dir/data" -m fast -w stop || return
  fi
  rm -rf -- "$recovery_dir"
}
