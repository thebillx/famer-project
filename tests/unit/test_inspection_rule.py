import math

import pytest

from packages.geospatial.agriscope_geospatial.inspection_rule import (
    sudden_whole_field_drop,
    worth_a_visit,
)

RAI = 1600.0


@pytest.mark.parametrize(
    ("changed_rai", "field_rai", "expected"),
    [
        (0.0, 19.0, False),
        # Real fields measured on 2026-12-30.
        (0.0586, 19.0, False),
        (0.6476, 19.08, False),
        (0.4, 347.6, False),
        (3.4131, 19.1, True),
        (4.3641, 19.1, True),
        # The share alone, and the size alone.
        (0.5, 10.0, True),
        (0.499, 10.0, False),
        (2.0, 347.6, True),
        (1.999, 347.6, False),
    ],
)
def test_worth_a_visit(changed_rai, field_rai, expected):
    assert worth_a_visit(changed_area_sqm=changed_rai * RAI, field_area_sqm=field_rai * RAI) is expected


@pytest.mark.parametrize("areas", [(-1.0, 10.0), (1.0, 0.0), (math.nan, 10.0), (1.0, math.inf)])
def test_worth_a_visit_rejects_unusable_areas(areas):
    with pytest.raises(ValueError):
        worth_a_visit(changed_area_sqm=areas[0], field_area_sqm=areas[1])


@pytest.mark.parametrize(
    ("share", "delta", "expected"),
    [
        (1.0, -0.426, True),
        (0.90, -0.35, True),
        (0.899, -0.60, False),
        (1.0, -0.349, False),
        (0.0, 0.10, False),
    ],
)
def test_sudden_whole_field_drop(share, delta, expected):
    assert sudden_whole_field_drop(changed_share_of_compared=share, mean_delta=delta) is expected


def test_sudden_whole_field_drop_rejects_unusable_numbers():
    with pytest.raises(ValueError):
        sudden_whole_field_drop(changed_share_of_compared=math.nan, mean_delta=-0.5)
