"""ADR-0016: daily scheduled field refresh, run once by the deployment's own scheduler.

    python -m apps.api.agriscope_api.jobs.refresh_fields

One run takes a session-level advisory lock, picks active fields (oldest check first,
never the demo organization), and for each field, in its own short transaction:
re-checks that everything is active, searches the catalog for the latest image, records
it idempotently, and warms the NDVI cache for the latest two eligible observations that
have none yet. Processing goes through the existing analysis path and the daily quota
guard. The job creates no alerts or notifications and makes no diagnosis.
"""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field as dataclass_field
from datetime import UTC, datetime
import json
import logging
from typing import Any
from uuid import UUID

from apps.api.agriscope_api.core.config import SettingsSnapshot, load_settings
from apps.api.agriscope_api.core.errors import ApiException
from apps.api.agriscope_api.core.logging import log_event
from apps.api.agriscope_api.providers.cdse_process import CdseProcessClient, CdseProcessQuotaExhausted
from apps.api.agriscope_api.providers.cdse_stac import CdseStacClient, CdseStacRateLimited
from apps.api.agriscope_api.services.provider_usage import ProviderUsageGuard
from apps.api.agriscope_api.services.satellite import SatelliteService

try:
    from sqlalchemy import text
except Exception:  # pragma: no cover - dependency-light validation path
    def text(value: str) -> str:  # type: ignore[misc]
        return value

LOGGER = logging.getLogger("agriscope.scheduled_refresh")
ACTOR = "system:scheduled-refresh"
LOCK_NAME = "agriscope.scheduled_field_refresh"
# Analysis outcomes that mean "this image cannot be measured", not "the provider failed".
UNMEASURABLE_CODES = {"satellite_insufficient_quality", "satellite_no_data", "satellite_request_too_large"}
PROVIDER_FAILURE_CODES = {"rate_limited", "satellite_temporarily_unavailable"}

# The one cross-organization read: identifiers only, active everywhere, demo excluded.
_SELECT_FIELDS = text(
    """
    SELECT f.id AS field_id, f.organization_id, farm.owner_user_id
    FROM fields f
    JOIN farms farm ON farm.id = f.farm_id AND farm.organization_id = f.organization_id
    JOIN organizations o ON o.id = f.organization_id
    JOIN memberships m ON m.organization_id = f.organization_id AND m.user_id = farm.owner_user_id
    LEFT JOIN field_refresh_state s ON s.field_id = f.id
    WHERE f.status = 'active' AND farm.status = 'active' AND o.status = 'active'
      AND m.status = 'active' AND o.slug <> :demo_slug
    ORDER BY s.last_checked_at ASC NULLS FIRST, f.created_at ASC, f.id ASC
    LIMIT :limit
    """
)

_STILL_ACTIVE = text(
    """
    SELECT 1
    FROM fields f
    JOIN farms farm ON farm.id = f.farm_id AND farm.organization_id = f.organization_id
    JOIN organizations o ON o.id = f.organization_id
    JOIN memberships m ON m.organization_id = f.organization_id AND m.user_id = farm.owner_user_id
    WHERE f.id = :field_id AND f.organization_id = :organization_id AND farm.owner_user_id = :owner_user_id
      AND f.status = 'active' AND farm.status = 'active' AND o.status = 'active'
      AND m.status = 'active' AND o.slug <> :demo_slug
    """
)

_READ_STATE = text(
    """
    SELECT warm_failures, consecutive_failures
    FROM field_refresh_state WHERE field_id = :field_id AND organization_id = :organization_id
    """
)

_WRITE_STATE = text(
    """
    INSERT INTO field_refresh_state
      (field_id, organization_id, last_checked_at, last_outcome, consecutive_failures,
       warm_failures, updated_at)
    VALUES (:field_id, :organization_id, :checked_at, :outcome, :consecutive_failures,
       CAST(:warm_failures AS jsonb), now())
    ON CONFLICT (field_id) DO UPDATE SET
      last_checked_at = EXCLUDED.last_checked_at,
      last_outcome = EXCLUDED.last_outcome,
      consecutive_failures = EXCLUDED.consecutive_failures,
      warm_failures = EXCLUDED.warm_failures,
      updated_at = now()
    WHERE field_refresh_state.organization_id = EXCLUDED.organization_id
    """
)


@dataclass(frozen=True)
class FieldTarget:
    field_id: UUID
    organization_id: UUID
    owner_user_id: UUID


@dataclass
class FieldResult:
    outcome: str
    discovered: bool = False
    warmed: int = 0
    provider_failure: bool = False
    rate_limited: bool = False
    quota_stopped: bool = False


@dataclass
class RunSummary:
    status: str = "completed"
    fields_checked: int = 0
    outcomes: dict[str, int] = dataclass_field(default_factory=dict)
    discovered: int = 0
    warmed: int = 0
    stopped_reason: str | None = None


class _RateLimitSpy:
    """Passes catalog searches through, counting each one and noting a rate limit.

    SatelliteService turns every catalog failure into one "temporarily unavailable"
    result; the job must still stop the run when the provider rate-limits it.
    """

    def __init__(self, provider: Any, guard: ProviderUsageGuard) -> None:
        self._provider = provider
        self._guard = guard
        self.rate_limited = False

    async def search_latest(self, geometry, *, now=None):
        await self._guard.record_catalog()
        try:
            return await self._provider.search_latest(geometry, now=now)
        except CdseStacRateLimited:
            self.rate_limited = True
            raise


class RefreshJob:
    def __init__(
        self,
        *,
        engine,
        session_factory,
        settings: SettingsSnapshot,
        stac_provider: Any,
        process_provider: Any,
        guard: ProviderUsageGuard,
        sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
        now: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        self._engine = engine
        self._session_factory = session_factory
        self._settings = settings
        self._stac = _RateLimitSpy(stac_provider, guard)
        self._process = process_provider
        self._sleep = sleep
        self._now = now
        self._processing_configured = bool(settings.cdse_client_id and settings.cdse_client_secret)

    async def run(self) -> RunSummary:
        summary = RunSummary()
        async with self._engine.connect() as lock_connection:
            locked = (await lock_connection.execute(
                text("SELECT pg_try_advisory_lock(hashtext(:name))"), {"name": LOCK_NAME}
            )).scalar()
            await lock_connection.commit()
            if not locked:
                summary.status = "skipped_locked"
                self._log_summary(summary)
                return summary
            try:
                await self._run_fields(summary)
            finally:
                await lock_connection.execute(text("SELECT pg_advisory_unlock(hashtext(:name))"), {"name": LOCK_NAME})
                await lock_connection.commit()
        self._log_summary(summary)
        return summary

    async def _run_fields(self, summary: RunSummary) -> None:
        targets = await self._select_targets()
        consecutive_provider_failures = 0
        for index, target in enumerate(targets):
            if index:
                await self._sleep(self._settings.refresh_field_delay_seconds)
            result = await self._refresh_one(target)
            summary.fields_checked += 1
            summary.warmed += result.warmed
            summary.discovered += int(result.discovered)
            summary.outcomes[result.outcome] = summary.outcomes.get(result.outcome, 0) + 1
            consecutive_provider_failures = consecutive_provider_failures + 1 if result.provider_failure else 0
            if result.quota_stopped:
                summary.stopped_reason = "quota_stopped"
            elif result.rate_limited:
                summary.stopped_reason = "provider_rate_limited"
            elif consecutive_provider_failures >= self._settings.refresh_max_consecutive_provider_failures:
                summary.stopped_reason = "consecutive_provider_failures"
            if summary.stopped_reason:
                break

    async def _select_targets(self) -> list[FieldTarget]:
        session = self._session_factory()
        try:
            rows = (await session.execute(_SELECT_FIELDS, {
                "demo_slug": self._settings.demo_organization_slug,
                "limit": self._settings.refresh_max_fields_per_run,
            })).mappings().all()
            await session.commit()
        finally:
            await session.close()
        return [FieldTarget(row["field_id"], row["organization_id"], row["owner_user_id"]) for row in rows]

    async def _refresh_one(self, target: FieldTarget) -> FieldResult:
        session = self._session_factory()
        try:
            result = await self._refresh_in_session(session, target)
            await session.commit()
        except Exception:
            await session.rollback()
            result = FieldResult("failed", provider_failure=False)
            await self._write_state_alone(target, result)
            log_event(LOGGER, logging.WARNING, "scheduled_refresh_field_failed", actor=ACTOR,
                field_id=str(target.field_id), organization_id=str(target.organization_id))
        finally:
            await session.close()
        log_event(LOGGER, logging.INFO, "scheduled_refresh_field", actor=ACTOR,
            field_id=str(target.field_id), organization_id=str(target.organization_id),
            outcome=result.outcome, warmed=result.warmed)
        return result

    async def _refresh_in_session(self, session, target: FieldTarget) -> FieldResult:
        scope = {"field_id": target.field_id, "organization_id": target.organization_id}
        previous = (await session.execute(_READ_STATE, scope)).mappings().one_or_none()
        still_active = (await session.execute(_STILL_ACTIVE, {
            **scope, "owner_user_id": target.owner_user_id, "demo_slug": self._settings.demo_organization_slug,
        })).first()
        if still_active is None:
            result = FieldResult("skipped_inactive")
            await self._write_state(session, target, result, previous)
            return result

        # The farm owner's ID is a scope key for the existing tenant-scoped repositories,
        # not an actor: the work is attributed to system:scheduled-refresh in logs.
        service = SatelliteService(session, self._settings, provider=self._stac, process_provider=self._process)
        owner, field_id = target.owner_user_id, target.field_id
        known = {item.observation_id for item in await service.list_observations(user_id=owner, field_id=field_id)}
        self._stac.rate_limited = False
        search = await service.search_latest(user_id=owner, field_id=field_id)
        if search.status == "temporarily_unavailable":
            result = FieldResult("provider_unavailable", provider_failure=True, rate_limited=self._stac.rate_limited)
            await self._write_state(session, target, result, previous)
            return result
        observations = await service.list_observations(user_id=owner, field_id=field_id)
        is_new = any(item.observation_id not in known for item in observations)
        result = FieldResult("new_image" if is_new else "no_data" if search.status == "no_data" else "no_new_image",
            discovered=is_new)

        # The latest eligible observation and the one before it, so the comparison can run.
        eligible = sorted((item for item in observations if item.analysis_eligible),
            key=lambda item: item.acquired_at, reverse=True)[:2]
        # Each acquisition keeps its own unmeasurable-attempt count; older ones are dropped.
        stored = _warm_failures(previous)
        warm_failures = {str(item.observation_id): stored[str(item.observation_id)]
            for item in eligible if str(item.observation_id) in stored}
        for observation in eligible:
            key = str(observation.observation_id)
            if observation.analysis_ready:
                warm_failures.pop(key, None)
                continue
            if warm_failures.get(key, 0) >= self._settings.refresh_max_warm_attempts:
                continue
            if not self._processing_configured:
                result.outcome = "processing_unconfigured"
                break
            try:
                async with session.begin_nested():
                    await service.get_observation_analysis_with_demo_flag(
                        user_id=owner, field_id=field_id, observation_id=observation.observation_id)
                result.warmed += 1
                warm_failures.pop(key, None)
            except CdseProcessQuotaExhausted:
                result.outcome, result.quota_stopped = "quota_stopped", True
                break
            except ApiException as exc:
                if exc.code in PROVIDER_FAILURE_CODES:
                    result.outcome, result.provider_failure = "provider_unavailable", True
                    result.rate_limited = exc.code == "rate_limited"
                    break
                if exc.code not in UNMEASURABLE_CODES:
                    raise
                # Not measurable: nothing is cached or shown, only counted so it is not retried forever.
                warm_failures[key] = warm_failures.get(key, 0) + 1
        await self._write_state(session, target, result, previous, warm_failures=warm_failures)
        return result

    async def _write_state(self, session, target: FieldTarget, result: FieldResult, previous,
        *, warm_failures: dict[str, int] | None = None) -> None:
        if warm_failures is None:
            warm_failures = _warm_failures(previous)
        failed = result.outcome in {"provider_unavailable", "failed"}
        consecutive = ((previous["consecutive_failures"] if previous else 0) + 1) if failed else 0
        await session.execute(_WRITE_STATE, {
            "field_id": target.field_id, "organization_id": target.organization_id,
            "checked_at": self._now(), "outcome": result.outcome, "consecutive_failures": consecutive,
            "warm_failures": json.dumps(warm_failures, sort_keys=True),
        })

    async def _write_state_alone(self, target: FieldTarget, result: FieldResult) -> None:
        session = self._session_factory()
        try:
            previous = (await session.execute(_READ_STATE, {
                "field_id": target.field_id, "organization_id": target.organization_id,
            })).mappings().one_or_none()
            await self._write_state(session, target, result, previous)
            await session.commit()
        except Exception:
            await session.rollback()
            log_event(LOGGER, logging.WARNING, "scheduled_refresh_state_write_failed", actor=ACTOR,
                field_id=str(target.field_id), organization_id=str(target.organization_id))
        finally:
            await session.close()

    def _log_summary(self, summary: RunSummary) -> None:
        log_event(LOGGER, logging.INFO, "scheduled_refresh_run", actor=ACTOR, status=summary.status,
            fields_checked=summary.fields_checked, outcomes=summary.outcomes,
            discovered=summary.discovered, warmed=summary.warmed,
            stopped_reason=summary.stopped_reason)


def _warm_failures(previous) -> dict[str, int]:
    raw = previous["warm_failures"] if previous else None
    if isinstance(raw, str):
        raw = json.loads(raw)
    if not isinstance(raw, dict):
        return {}
    return {str(key): int(value) for key, value in raw.items() if isinstance(value, int) and value > 0}


def build_job(settings: SettingsSnapshot, engine, session_factory) -> RefreshJob:
    guard = ProviderUsageGuard(session_factory, settings)
    stac = CdseStacClient(
        stac_url=settings.cdse_stac_url,
        timeout_seconds=settings.satellite_search_timeout_seconds,
        lookback_days=settings.satellite_search_lookback_days,
        max_cloud_cover_percent=settings.satellite_max_cloud_cover_percent,
    )
    process = CdseProcessClient(
        client_id=settings.cdse_client_id,
        client_secret=settings.cdse_client_secret,
        token_url=settings.cdse_token_url,
        process_url=settings.cdse_process_url,
        statistics_url=settings.cdse_statistical_url,
        timeout_seconds=settings.satellite_search_timeout_seconds,
        max_cloud_cover_percent=settings.satellite_max_cloud_cover_percent,
        reserve_request=guard.reserve_processing,
    )
    return RefreshJob(engine=engine, session_factory=session_factory, settings=settings,
        stac_provider=stac, process_provider=process, guard=guard)


async def main() -> int:
    from apps.api.agriscope_api.db.session import create_engine, create_session_factory

    logging.basicConfig(level=logging.INFO, format="%(message)s")
    settings = load_settings()
    engine = create_engine(settings)
    try:
        summary = await build_job(settings, engine, create_session_factory(engine)).run()
    finally:
        await engine.dispose()
    return 0 if summary.status in {"completed", "skipped_locked"} else 1


if __name__ == "__main__":  # pragma: no cover - entry point for the deployment scheduler
    raise SystemExit(asyncio.run(main()))
