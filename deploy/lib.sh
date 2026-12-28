# Shared by the scripts in this folder.
set -euo pipefail
umask 077
cd "$(dirname "${BASH_SOURCE[0]}")"
export PILOT_ENV_FILE="${PILOT_ENV_FILE:-pilot.env}"
ENV_FILE="$PILOT_ENV_FILE"
[[ -f "$ENV_FILE" ]] || { echo "Missing $ENV_FILE. Copy pilot.env.example first." >&2; exit 1; }
compose() { docker compose --env-file "$ENV_FILE" -f compose.yml "$@"; }
psql_db() { compose exec -T db psql -v ON_ERROR_STOP=1 -U agriscope -d "$1" -Atc "$2"; }
