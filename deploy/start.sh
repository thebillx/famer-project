#!/usr/bin/env bash
# Build and start, or update, the whole trial. Data is kept.
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
for name in SITE_HOST POSTGRES_PASSWORD SESSION_SECRET ENCRYPTION_KEY REGISTRATION_INVITE_CODE \
  CDSE_CLIENT_ID CDSE_CLIENT_SECRET CDSE_DAILY_SOFT_LIMIT_REQUESTS CDSE_DAILY_HARD_LIMIT_REQUESTS; do
  grep -qE "^$name=.+" "$ENV_FILE" || { echo "$name is empty in $ENV_FILE" >&2; exit 1; }
done
compose build
# An update changes the database, so keep a copy from just before it.
if [[ -n "$(compose ps -q db)" ]]; then ./backup.sh; fi
compose up -d --wait --wait-timeout 180
compose ps
