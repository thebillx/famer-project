"""When a measured NDVI drop is worth a visit (ADR-0020).

The changed cells themselves are defined by ADR-0010 (NDVI delta <= -0.10). This rule only
decides what their extent means for the person who owns the field. The numbers are provisional:
the owner accepted them for the trial, before any comparison with real visits.
"""

from __future__ import annotations

import math

INSPECTION_POLICY_VERSION = "agriscope-inspection-v2-provisional"

SQM_PER_RAI = 1600.0
# Go and look when the drop covers this share of the field, or this many rai, whichever comes first.
MIN_CHANGED_SHARE = 0.05
MIN_CHANGED_RAI = 2.0
# Fewer changed cells than this never ask for a visit: in a field of about one rai, a single
# 10 m cell is already 5%.
MIN_CHANGED_CELLS = 3
# One image that loses this much over nearly every compared cell needs a second image first.
SUDDEN_CHANGED_SHARE = 0.90
SUDDEN_MEAN_DELTA = -0.35


def _finite(*values: float) -> bool:
    return all(math.isfinite(value) for value in values)


def worth_a_visit(*, changed_area_sqm: float, changed_cell_count: int, field_area_sqm: float) -> bool:
    """Whether the drop is large enough, by share of the field or by its own size."""

    if not _finite(changed_area_sqm, field_area_sqm) or changed_area_sqm < 0 or field_area_sqm <= 0:
        raise ValueError("areas must be finite, with a positive field area")
    if changed_area_sqm == 0 or changed_cell_count < MIN_CHANGED_CELLS:
        return False
    return (
        changed_area_sqm / field_area_sqm >= MIN_CHANGED_SHARE
        or changed_area_sqm / SQM_PER_RAI >= MIN_CHANGED_RAI
    )


def sudden_whole_field_drop(*, changed_share_of_compared: float, mean_delta: float) -> bool:
    """Whether one image dropped so far and so widely that the next image must confirm it."""

    if not _finite(changed_share_of_compared, mean_delta):
        raise ValueError("share and delta must be finite")
    return changed_share_of_compared >= SUDDEN_CHANGED_SHARE and mean_delta <= SUDDEN_MEAN_DELTA
