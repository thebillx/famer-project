# Shared by the scripts in this folder.
set -euo pipefail
umask 077
cd "$(dirname "${BASH_SOURCE[0]}")"
export PILOT_ENV_FILE="${PILOT_ENV_FILE:-pilot.env}"
ENV_FILE="$PILOT_ENV_FILE"
[[ -f "$ENV_FILE" ]] || { echo "Missing $ENV_FILE. Copy pilot.env.example first." >&2; exit 1; }
compose_files=(-f compose.yml)
if grep -qE '^TRAEFIK_(ENTRYPOINT|CERTRESOLVER)=.+' "$ENV_FILE"; then
  for name in TRAEFIK_ENTRYPOINT TRAEFIK_CERTRESOLVER; do
    grep -qE "^$name=[A-Za-z0-9_-]+$" "$ENV_FILE" || { echo "Set both TRAEFIK_ names in $ENV_FILE without quotes or spaces, or leave both empty." >&2; exit 1; }
  done
  compose_files+=(-f compose.traefik.yml)
fi
compose() { docker compose --env-file "$ENV_FILE" "${compose_files[@]}" "$@"; }
psql_db() { compose exec -T db psql -v ON_ERROR_STOP=1 -U agriscope -d "$1" -Atc "$2"; }
