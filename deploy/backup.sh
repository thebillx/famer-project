#!/usr/bin/env bash
# One backup file per run. Files, and databases set aside by a restore, go after 6 days,
# so with a daily run nothing outlives the 7 days that /privacy promises.
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
mkdir -p backups
file="backups/agriscope-$(date -u +%Y%m%dT%H%M%SZ).dump"
trap 'rm -f "$file.part"' EXIT
compose exec -T db pg_dump -U agriscope -d agriscope -Fc > "$file.part"
# A cut-off file must never pass for a backup.
compose exec -T db pg_restore -f /dev/null < "$file.part"
mv "$file.part" "$file"
find backups -name 'agriscope-*.dump' -mmin +8640 -delete
expired="$(psql_db postgres "SELECT datname FROM pg_database WHERE datname ~ '^agriscope_before_[0-9]{14}\$' AND to_timestamp(right(datname, 14), 'YYYYMMDDHH24MISS') < now() - interval '6 days'")"
for name in $expired; do compose exec -T db dropdb -U agriscope "$name" < /dev/null; done
echo "Saved deploy/$file"
