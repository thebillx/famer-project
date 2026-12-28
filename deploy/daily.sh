#!/usr/bin/env bash
# Once a day from cron: a backup, then new satellite images within the daily limit.
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
status=0
./backup.sh || status=1
compose exec -T api python -m apps.api.agriscope_api.jobs.refresh_fields || status=1
exit $status
