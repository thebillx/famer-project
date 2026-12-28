#!/usr/bin/env bash
# ./account.sh reset-password EMAIL
# ./account.sh delete EMAIL --yes
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
compose exec -T api python -m apps.api.agriscope_api.jobs.accounts "$@"
