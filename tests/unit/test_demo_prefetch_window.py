from datetime import UTC, datetime
from types import SimpleNamespace

from scripts.demo_prefetch_real import observations_in_window


def test_only_dates_inside_the_searched_period_count():
    def seen(*day):
        return SimpleNamespace(acquired_at=datetime(*day, 3, 48, tzinfo=UTC))

    bundled = [seen(2025, 2, 12), seen(2025, 2, 2)]
    start, end = datetime(2026, 6, 20, tzinfo=UTC), datetime(2026, 12, 17, tzinfo=UTC)
    assert observations_in_window(bundled, start, end) == []
    new = seen(2026, 12, 1)
    assert observations_in_window([new, *bundled], start, end) == [new]
