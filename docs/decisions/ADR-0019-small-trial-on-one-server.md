# ADR-0019: Small trial on one server

Status: Accepted for a local feature branch. On 2026-12-28 the owner chose to start with a trial
for about 20 people, after a plan that listed controlled sign-up, owner-run password reset, the data
page, backups and a local rehearsal. Starting it on the server is a separate owner decision.
Date: 2026-12-28

## Context

The app only ran in development mode, anyone who found it could register, a forgotten password
had no way back, and there was no backup. The owner has one server and a strict rule against
anything that can cost money.

## Decision

1. **One server, Docker Compose, Caddy for https.** Only Caddy listens publicly. PostgreSQL sits
   on an internal network. The API stays one process, because the abuse limiter counts in memory.
   On a server where Traefik already serves other sites, Traefik keeps the public ports and https,
   and Caddy stands behind it with the same limits and headers (added 2026-12-29).
2. **Open sign-up.** The owner decided on 2026-12-28 that people register from the web page
   like any normal user, without an invite code. The existing per-address and per-email
   registration limits stay, and the daily CDSE limit (ADR-0016) is shared by everyone.
3. **Account help is a command, not an endpoint.** The owner can reset a password, which signs
   that person out within 15 minutes, or delete an account with all its data. An account that shares an
   organization is refused.
4. **A plain data page** at `/privacy`. It says that deleting a field in the app only hides it.
5. **Daily job:** a backup kept under 7 days, then the ADR-0016 refresh within its quota limits.
6. **No new paid service and no new application dependency.** The EOX map stays free only while
   the trial earns nothing (ADR-0017).

## Consequences

- Anyone who finds the address can register, so accounts can pass 20. More fields then wait
  for later days once the shared satellite limit is reached.
- People need a way to reach the owner for a password reset or deletion. The web page names
  the AgriScope caretaker but no address; the owner must choose one before the trial opens.
- The owner briefly knows a reset password, and there is no page for changing it yet.
- Going to about 100 people needs password reset by email, monitoring and a load test first.
- An access token already issued stays valid for up to 15 minutes after a reset.
- Rollback: check out the previous commit and run `start.sh`; there is no database migration here.
