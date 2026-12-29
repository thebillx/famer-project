# Deployment

## Development

Use Docker Compose for PostgreSQL/PostGIS, Redis, and object storage. Application containers are added after the foundation slice is wired.

## Local API setup after dependency installation

```bash
docker compose up -d postgres redis minio
cd apps/api
alembic upgrade head
cd ../..
uvicorn apps.api.agriscope_api.main:app --reload
```

Validation commands:

```bash
python3 -m unittest discover -s tests/unit
python3 -m unittest discover -s tests/contract
docker compose config
```

Do not run production with `.env.example` secrets. Production must set strong secrets and `COOKIE_SECURE=true`.

## Small trial on one server

ADR-0019. Everything runs from the `deploy` folder with Docker Compose. The owner enters the
secrets, approves the start, and first gets an approved security review of the exact commit.

1. Use an x86-64 server. Point the address at it and allow only ports 22, 80 and 443 in its firewall.
   Use an IPv4 (A) record only: over IPv6 Docker shows every visitor as one address, so they
   would all share one abuse limit.
   If Traefik already holds ports 80 and 443 there, keep it and set `TRAEFIK_ENTRYPOINT` and
   `TRAEFIK_CERTRESOLVER` in step 2. It must run on the host network and must keep its default of
   ignoring `X-Forwarded-For` from visitors, and it must redirect http to https itself.
2. `cp pilot.env.example pilot.env`, fill it in on the server, `chmod 600 pilot.env`.
3. `./start.sh` builds and starts everything. Run it again after an update; it backs up first.
   Then open a field and see that its satellite image and measurement appear: the health checks
   stay green even when images cannot be opened.
4. `./backup.sh`, then `./restore.sh backups/FILE.dump` to prove the backup opens.
5. Add the daily job with `crontab -e`:
   `30 1 * * * cd /path/to/deploy && ./daily.sh >> daily.log 2>&1`

Day to day:

- Forgotten password: `./account.sh reset-password EMAIL`. Give the new password to that person
  privately. The app has no page for changing it yet.
- Delete a person and their data: `./account.sh delete EMAIL --yes`. Backups made before that
  expire within 7 days, as `/privacy` promises. After such a deletion do not restore an older
  backup without deleting the person again.
- Copy a backup off the server regularly. Backups on the same server do not survive losing it.
  Delete each copy within 7 days, the same promise as on the server.
- Old backups go only when the daily job runs. Look at `daily.log` every few days.
- `./restore.sh FILE --replace` puts a backup in use and keeps the earlier database under
  another name for 6 days.

## Production requirements

- Production container images.
- Reverse proxy with TLS and security headers.
- Database migrations before API rollout.
- Health, readiness, and dependency endpoints.
- Worker health checks.
- Scheduled backup scripts.
- Restore runbook.
- Dependency and image scanning.
- Centralized JSON logs and metrics.

## Backup

Back up PostgreSQL, object storage metadata, and generated report artifacts. Test restore before claiming production readiness.
