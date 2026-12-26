"""ADR-0016: deployment-wide daily counter and cap for CDSE requests.

One CDSE credential serves the whole deployment, so the quota belongs to the account,
not a tenant: the counter has no organization column and reading it is not a tenant
read. Each reservation commits on its own short session, never inside the caller's
transaction, and is never refunded (CDSE may bill a request whose analysis fails).
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, date, datetime
import logging

from apps.api.agriscope_api.core.config import SettingsSnapshot
from apps.api.agriscope_api.core.logging import log_event
from apps.api.agriscope_api.providers.cdse_process import CdseProcessQuotaExhausted

try:
    from sqlalchemy import text
except Exception:  # pragma: no cover - dependency-light validation path
    def text(value: str) -> str:  # type: ignore[misc]
        return value

LOGGER = logging.getLogger("agriscope.provider_usage")
PROVIDER = "cdse"

# The WHERE on the conflict branch makes the cap atomic: concurrent reservations
# serialize on the row, and one that would pass the cap updates nothing and returns
# no row. A NULL cap means unlimited, but every request is still counted.
_RESERVE = text(
    """
    INSERT INTO provider_usage_daily (usage_date, provider, kind, request_count)
    SELECT :usage_date, :provider, :kind, 1
    WHERE CAST(:hard_limit AS integer) IS NULL OR 1 <= CAST(:hard_limit AS integer)
    ON CONFLICT (usage_date, provider, kind) DO UPDATE
    SET request_count = provider_usage_daily.request_count + 1, updated_at = now()
    WHERE CAST(:hard_limit AS integer) IS NULL
       OR provider_usage_daily.request_count + 1 <= CAST(:hard_limit AS integer)
    RETURNING request_count
    """
)


class ProviderUsageGuard:
    def __init__(
        self,
        session_factory,
        settings: SettingsSnapshot,
        today: Callable[[], date] = lambda: datetime.now(UTC).date(),
    ) -> None:
        self._session_factory = session_factory
        self._soft_limit = settings.cdse_daily_soft_limit_requests
        self._hard_limit = settings.cdse_daily_hard_limit_requests
        self._today = today

    async def reserve_processing(self) -> None:
        """Count one processing request, or raise CdseProcessQuotaExhausted at the cap."""
        count = await self._increment("processing", self._hard_limit)
        if count is None:
            log_event(LOGGER, logging.WARNING, "provider_quota_exhausted",
                provider=PROVIDER, kind="processing", hard_limit=self._hard_limit)
            raise CdseProcessQuotaExhausted("daily cdse processing cap reached")
        # Counts are unique per day, so exactly one request crosses the soft limit.
        if self._soft_limit is not None and count == self._soft_limit + 1:
            log_event(LOGGER, logging.WARNING, "provider_quota_soft_limit_crossed",
                provider=PROVIDER, kind="processing", soft_limit=self._soft_limit, count=count)

    async def record_catalog(self) -> None:
        """Count one catalog search; catalog searches never consume the processing cap."""
        await self._increment("catalog", None)

    async def _increment(self, kind: str, hard_limit: int | None) -> int | None:
        session = self._session_factory()
        try:
            result = await session.execute(_RESERVE, {
                "usage_date": self._today(), "provider": PROVIDER, "kind": kind, "hard_limit": hard_limit,
            })
            row = result.first()
            await session.commit()
        except Exception:
            await session.rollback()
            raise
        finally:
            await session.close()
        return None if row is None else int(row[0])
