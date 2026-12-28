#!/usr/bin/env bash
# ./restore.sh FILE            try the backup in a separate database, then drop it
# ./restore.sh FILE --replace  put it in use; the current database is kept under another name
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
file="${1:?usage: ./restore.sh backups/FILE.dump [--replace]}"
mode="${2:-}"
[[ -f "$file" && ( -z "$mode" || "$mode" == --replace ) ]] || { echo "usage: ./restore.sh backups/FILE.dump [--replace]" >&2; exit 1; }
stamp="$(date -u +%Y%m%d%H%M%S)"
restored="agriscope_restore_$stamp"
compose exec -T db createdb -U agriscope -T template0 "$restored"
api_stopped=false
clean_up() {
  # After a failure the database in use is untouched, so put the API back.
  compose exec -T db dropdb -U agriscope --if-exists "$restored" || true
  if [[ "$api_stopped" == true ]]; then compose start api || true; fi
}
trap clean_up EXIT
compose exec -T db pg_restore -U agriscope -d "$restored" --exit-on-error < "$file"
echo "People, fields, measurements in the backup:"
psql_db "$restored" "SELECT (SELECT count(*) FROM users), (SELECT count(*) FROM fields), (SELECT count(*) FROM field_observation_analyses)"
if [[ "$mode" != --replace ]]; then echo "The backup works. Nothing in use was changed."; exit 0; fi
api_stopped=true
compose stop api
psql_db postgres "SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE datname = 'agriscope'" > /dev/null
# Both names change together or not at all.
psql_db postgres "BEGIN; ALTER DATABASE agriscope RENAME TO agriscope_before_$stamp; ALTER DATABASE $restored RENAME TO agriscope; COMMIT"
trap - EXIT
compose up -d --wait api
echo "Restored. The earlier database is kept as agriscope_before_$stamp for 6 days."
