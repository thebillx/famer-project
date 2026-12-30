# ADR-0016: Scheduled field refresh and CDSE processing quota guard

Status: Accepted by the owner on 2026-12-26, with every recommended option below.
Date: 2026-12-26

## Context

The owner-approved MVP scope (agreed in conversation on 2026-12-26, not yet recorded
in `docs/product/`) includes two items: new Sentinel-2 images arriving without a user
action, and a guard on CDSE quota. Today:

- New acquisitions arrive only in two ways: the user-triggered `search_latest`
  (`apps/api/agriscope_api/services/satellite.py`) and the user-requested,
  bounded, synchronous discovery of ADR-0011.
- NDVI analysis is lazy: the first view computes and caches it (ADR-0010). The farm
  inspection overview and farm cards read **cached analyses only**
  (`get_farm_inspection_overview` → `list_cached_analyses_for_farm`). An image that
  was found but never opened therefore does not change "ควรไปดู" (the farm overview's
  "go check" flag).
- Acquisition writes are idempotent but always return a row. `upsert_acquisition`
  is `ON CONFLICT (field_id, provider, provider_item_id) DO UPDATE … RETURNING`, so
  the caller cannot tell a new image from a known one. On conflict it does not update
  the stored geometry fingerprint.
- Analysis caches upsert on `(observation, algorithm_version, geometry_hash)`.
  `_observation_analysis` takes a row lock (`SELECT … FOR UPDATE`) and then makes up
  to two CDSE processing calls (Statistical, then Process), each bounded by the
  configured timeout plus one token retry.
- **No usage counter exists in the deployed schema.** `api_usage_daily` and the
  alert and audit tables appear only in `apps/api/migrations/versions/0001_core_schema.sql`,
  a design SQL file that Alembic never runs. The Alembic chain (`20260801_0001` …
  `20260926_0008`) does not create them.
- `docs/api-integration.md` requires soft and hard quota limits that are configured,
  not hardcoded. New processing stops at the hard limit, and the admin is notified
  before the soft limit.
- The STAC client sends no credentials (`providers/cdse_stac.py`). Only processing
  needs the CDSE OAuth client.
- `docs/architecture.md` describes a daily scheduler that also runs anomaly rules and
  alerts. `apps/worker` does not exist. ADR-0013 sits untracked in the owner's
  worktree and is marked "Accepted" for a history-backfill queue boundary only. It
  excludes a scheduler within its own scope.

### Relationship to earlier decisions

- **ADR-0010:** cache identity and semantics are unchanged. This ADR adds a second,
  automatic trigger that warms the same cache.
- **ADR-0011:** its user-requested discovery path is unchanged. ADR-0011 said
  discovery happens "without automatic provider work". This ADR deliberately adds a
  separate automatic path, so accepting it amends that stance for refresh only.
- **ADR-0013:** not used. A later ADR may move per-field work behind a queue with the
  same rules as below.
- **docs/architecture.md:** this slice covers discovery and warm-up only. Anomaly rules
  and alerts stay out, so the architecture text needs a note when this is implemented.

## Decision

### 1. A daily one-shot command, with no queue and no new dependency

A command such as `python -m agriscope_api.jobs.refresh_fields`, run by the
deployment's own scheduler (cron, systemd timer, or platform CronJob). The schedule
lives in deployment configuration and stays owner-controlled.

- **Single run:** the command opens one dedicated connection and takes a
  **session-level** PostgreSQL advisory lock on it (`pg_try_advisory_lock`). If the
  lock is held, it exits at once. The lock is released when the command exits. Field
  work uses separate sessions.
- **Selection:** active fields on active farms in active organizations, excluding the
  demo organization (§6), oldest check first, up to `REFRESH_MAX_FIELDS_PER_RUN`.
- **Pacing:** fields are processed one at a time with a configured delay. The run stops
  early after `REFRESH_MAX_CONSECUTIVE_PROVIDER_FAILURES`, or on a provider
  rate-limit response.
- **Rate limits:** the job does not pass through the per-user satellite rate limits
  that ADR-0010 relies on. `REFRESH_MAX_FIELDS_PER_RUN` plus the quota guard (§4)
  replace them as the cost bound.
- **Logging:** one structured line per field and one summary per run, with actor
  `system:scheduled-refresh`. No secrets, tokens, raw provider responses or geometry.

### 2. Per-field work in one short transaction per field

Each field gets its own session and transaction, committed or rolled back before the
next field. No transaction spans fields.

1. **Re-check:** re-read the field, farm, organization and the farm owner's
   membership. Skip with `skipped_inactive` unless all of these are active:
   - field status
   - farm status
   - `organizations.status` (checked explicitly, because `FarmRepository.get_field`
     does not check it)
   - membership status
2. **Discover:** search STAC for the latest Sentinel-2 L2A item in the existing
   look-back window, with the existing cloud filter. This needs no credentials.
3. **Record:** upsert it with the existing idempotent write.
4. **Decide whether to warm,** independent of whether the image is new. Find the
   latest acquisition that passes the existing cloud and provenance checks, including
   a stored geometry hash equal to the current one. Warm it only if:
   - it has no cached analysis for the current algorithm version, **and**
   - its warm-up has not already failed `REFRESH_MAX_WARM_ATTEMPTS` times (§3).

   Do the same for the previous eligible acquisition, so the change comparison can run.
   An acquisition whose stored hash differs from the current geometry is
   **ineligible** under existing rules and is never warmed. This trigger also picks up
   images found in a run that failed or stopped before warming.
5. **Warm** through the existing analysis path. Before each CDSE processing call, the
   quota guard (§4) must reserve that call. This keeps the existing bounded
   row-lock-then-provider pattern: one field at a time, the same timeouts as request
   time, and no lock held across fields.
6. **Record state:** write the outcome to the refresh state (§3).

The valid-pixel quality gate runs after CDSE has computed the result, so warm-up
itself spends quota. Today an insufficient-quality result persists nothing: the
analysis path raises and caches no row. The job records it only in
`field_refresh_state`, as the outcome and the per-acquisition warm-failure count. It is
never cached or presented as an analysis, and never as normal. No NDVI formula, threshold or comparison rule changes. The job creates **no
alerts or notifications** and makes no diagnosis.

### 3. New tables, in one new Alembic migration

**`field_refresh_state`**, organization-scoped like every tenant table:

| Column | Notes |
| --- | --- |
| `field_id` | primary key |
| `organization_id` | |
| `last_checked_at` | |
| `last_outcome` | one of `new_image`, `no_new_image`, `no_data`, `provider_unavailable`, `processing_unconfigured`, `quota_stopped`, `skipped_inactive`, `failed` |
| `consecutive_failures` | |
| `warm_failures` | JSON object: acquisition id → unmeasurable warm attempts, pruned each run to the latest two eligible acquisitions, so each one has its own cap |
| `updated_at` | |

No public API exposes this table in this slice.

**`provider_usage_daily`**, a deployment-level counter that holds no tenant data:

| Column | Notes |
| --- | --- |
| `usage_date` (UTC) | |
| `provider` | |
| `kind` | `processing` or `catalog` |
| `request_count` | |
| `updated_at` | |

Unique key: `(usage_date, provider, kind)`. The design-only `api_usage_daily`
(nullable organization, no unique key) is **not** used.

### 4. CDSE processing quota guard

- **One deployment-wide limit.** One CDSE credential serves the whole deployment, so
  the real quota is per account. The counter has no organization column, and reading
  it is not a tenant read.
- **Atomic reserve before the call.** Each processing request does a short,
  separately committed upsert of the form
  `INSERT … ON CONFLICT … DO UPDATE SET request_count = request_count + 1 WHERE request_count + 1 <= :hard_limit RETURNING request_count`.
  If no row comes back, the hard limit is reached and CDSE is not called.
- **No refund.** A reservation is not refunded when the analysis later fails, because
  CDSE may still bill it. The counter can over-count, but never under-count.
- **Covered paths:** every processing call, from the job and from user-triggered
  preview, analysis, raster and compare. That includes the two direct
  `CdseProcessClient` constructions in `get_preview` and `get_ndvi_summary`, which
  bypass `_process_provider`. The reservation lives inside `CdseProcessClient`, just
  before each HTTP processing request, so token retries are reserved too. Catalog
  searches are counted in `catalog` and do not consume the processing limit.
- **Own connection:** each reservation commits on its own short-lived session or
  connection, never inside the field or request transaction that holds the analysis
  row lock.
- **Configuration:** `CDSE_DAILY_SOFT_LIMIT_REQUESTS` and
  `CDSE_DAILY_HARD_LIMIT_REQUESTS`. Both are unset by default, which means unlimited
  for local and demo use. Each new analysis costs about 2 processing requests, plus a
  possible token retry. One new image can therefore cost about 4 when the previous
  observation is also warmed.
- **Soft limit:** the job and the request path log a structured warning when they
  cross it. The admin notification channel that `docs/api-integration.md` asks for is
  **not** built in this slice. It is an owner decision.
- **Explicit API change.** At the hard limit, user-triggered processing endpoints
  return `ApiException("provider_quota_exhausted", …, 503)` with a Thai message along
  the lines of "ใช้โควต้าประมวลผลภาพดาวเทียมของวันนี้ครบแล้ว ลองใหม่พรุ่งนี้" ("today's
  satellite processing quota is used up; try again tomorrow"). The implementation must
  update `docs/api/openapi.yaml` and show the message in the UI. Cached results stay
  readable.
- **Processing units:** not estimated. The provider's own accounting is the source of
  truth.

### 5. Tenant scope and acting identity

- **One cross-organization read:** the field enumeration in §1, which returns only
  identifiers (`field_id`, `organization_id`, `farm owner_user_id`). The usage
  counter is deployment-level, not a tenant read.
- **Scoped access afterwards:** all reads and writes for a field use the existing
  tenant-scoped repositories. The farm owner's user ID fills the repositories'
  ownership predicate, so no repository rewrite is needed. It is a **scope key, not an
  actor**: logs attribute the work to `system:scheduled-refresh`.
- **No actor column today:** current acquisition and analysis rows carry none, so no
  write is attributed to a person in the database. A real audit log is a separate
  item. The audit tables in the design SQL are not deployed.
- **No hardcoded organization:** organization IDs are never hardcoded or taken from
  input.

### 6. Demo and credentials

- **Demo excluded.** The whole demo organization is always excluded. It is identified
  by a configured slug, `DEMO_ORGANIZATION_SLUG`, defaulting to the existing demo
  constant, never by a hardcoded ID. There is no include flag, so live CDSE data can
  never mix into the privacy-safe demo window.
- **Missing credentials.** Discovery (STAC) still runs. Warm-up is skipped with
  `processing_unconfigured`, and the run summary reports it.

## Consequences

- After each scheduled run, new images, NDVI and "ควรไปดู" update without anyone
  opening the app. The read paths are unchanged.
- Cost is bounded by `REFRESH_MAX_FIELDS_PER_RUN`, about 4 processing requests per new
  image, the per-acquisition warm-attempt cap, and the hard limit. Runs converge
  safely: writes are idempotent upserts, and the warm trigger is "no cache yet", not
  "new row".
- Processing is reused at request time, without a queue. Runs are sequential, so very
  large tenants will need the queue path later.
- Deployment supplies the schedule and the CDSE credentials. Neither is in the
  repository.

## Out of scope

- Alerts, notifications and the "visited" status
- The admin notification channel for the soft limit
- History backfill (ADR-0011, ADR-0013)
- Sentinel-1, NDRE and Landsat
- Production enablement and scheduler infrastructure
- UI beyond the quota-exhausted message

## Owner decisions (accepted 2026-12-26, all as recommended)

1. **Frequency:** once a day. A day with no new image costs one credential-free
   catalog search per field.
2. **Automatic NDVI warm-up:** yes, so "ควรไปดู" updates without anyone opening the app.
3. **Quota guard scope:** every processing call, including user-triggered ones, with
   the explicit `provider_quota_exhausted` API change (§4).
4. **Starting values** for the free CDSE tier (30,000 requests a month, overage 0):
   `CDSE_DAILY_HARD_LIMIT_REQUESTS=800`, `CDSE_DAILY_SOFT_LIMIT_REQUESTS=600`,
   `REFRESH_MAX_FIELDS_PER_RUN=100`, `REFRESH_MAX_WARM_ATTEMPTS=3`. They are
   deployment configuration; the code keeps them unset (unlimited) by default.
5. **Acting identity:** the farm owner's ID as the scope key, with
   `system:scheduled-refresh` attribution in logs.
6. **Soft-limit notice:** log-only for now.
7. **Two new tables and one migration** (§3): approved.
8. **ADR-0011's "no automatic provider work" stance** is amended for refresh only.

### Amendment, 2026-12-30: the first measurement follows the save

Accepted by the owner. Right after a person saves a new field, the web app calls the
existing latest-image search and the ADR-0011 history search for the 45 days before that
image, then measures the newest clear image and the clear one before it, once, trying at
most three images. The field can then be compared from its first day. A field with no
measurement, or only one, offers the same step as one button. No endpoint, table or
limit is added: the searches use the free catalog, measuring is covered by the quota guard
(§4), and opening a field never starts them. This amends ADR-0011's "without automatic
provider work" for the moment after a save only.

### Amendment, 2026-12-30: a lower daily limit

Accepted by the owner. The CDSE quota page now lists 10,000 requests and 10,000 processing units
a month for general users, not the 30,000 this ADR started from. The starting values become
`CDSE_DAILY_HARD_LIMIT_REQUESTS=300` and `CDSE_DAILY_SOFT_LIMIT_REQUESTS=250`: at most 9,300
requests in a 31-day month. It replaces the two limits of owner decision 4; the job may stop at
the limit and go on the next day. The provider's own account page stays the source of truth.

## Validation plan

Unit tests with a fake provider:

- Two runs with the same provider data create no duplicate acquisitions or analyses.
- An image found in a failed run is warmed by the next run.
- A geometry-mismatched acquisition is never warmed.
- An inactive field, farm, organization or membership is skipped.
- Consecutive provider failures stop the run.
- The warm-attempt cap stops retrying one acquisition.
- An insufficient-quality result is never cached or presented as normal.

Quota tests:

- Concurrent reservations never exceed the hard limit.
- A failed analysis does not refund its reservation.
- The hard limit returns `provider_quota_exhausted` on user-triggered paths, and
  cached reads still work.

Integration tests against the test database:

- The session advisory lock blocks a second concurrent run.
- Organization scope holds across two tenants.
- The demo organization is never selected.

There are no real CDSE calls in CI. Before the implementation slice is called complete,
one manual run against real CDSE, using credentials the owner provides, serves as
release evidence.
