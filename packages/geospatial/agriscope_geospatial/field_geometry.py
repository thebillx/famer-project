"""Field-boundary geometry validation helpers."""

from __future__ import annotations

from dataclasses import dataclass
from decimal import ROUND_CEILING, Decimal
import hashlib
import json
from typing import Any

RAI_PER_SQM = 1 / 1600
THAILAND_WEST = 97.34
THAILAND_SOUTH = 5.61
THAILAND_EAST = 105.64
THAILAND_NORTH = 20.47
MAX_FIELD_POSITIONS = 2_000
# The satellite measurement covers at most this many cells (about 5 x 5 km), counted as in
# cdse_process.py, so a larger outline could be saved but never measured.
MEASUREMENT_CELL_DEGREES = Decimal("0.00009")
MAX_MEASUREMENT_CELLS = 512 * 512


@dataclass(frozen=True)
class GeometryValidationResult:
    geometry: dict[str, Any]


def sqm_to_rai(area_sqm: float) -> float:
    return round(float(area_sqm) * RAI_PER_SQM, 4)


def geometry_fingerprint(geometry: dict[str, Any]) -> str:
    """Return a stable identity for the exact persisted GeoJSON geometry."""
    canonical = json.dumps(
        geometry,
        ensure_ascii=False,
        allow_nan=False,
        sort_keys=True,
        separators=(",", ":"),
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def validate_field_polygon(geometry: dict[str, Any]) -> GeometryValidationResult:
    try:
        from shapely.geometry import shape  # type: ignore[import-untyped]
    except Exception:  # pragma: no cover - dependency-light unit path
        shape = None

    if not isinstance(geometry, dict):
        raise ValueError("geometry must be a GeoJSON object")
    if geometry.get("type") != "Polygon":
        raise ValueError("field geometry must be a GeoJSON Polygon")
    coordinates = geometry.get("coordinates")
    if not isinstance(coordinates, list) or not coordinates:
        raise ValueError("polygon coordinates are required")
    exterior = coordinates[0]
    if not isinstance(exterior, list) or len(exterior) < 4:
        raise ValueError("polygon exterior ring must have at least 4 positions")
    if exterior[0] != exterior[-1]:
        raise ValueError("polygon exterior ring must be closed")

    if sum(len(ring) for ring in coordinates if isinstance(ring, list)) > MAX_FIELD_POSITIONS:
        raise ValueError("polygon has too many positions")
    for ring in coordinates:
        if not isinstance(ring, list) or len(ring) < 4:
            raise ValueError("polygon rings must have at least 4 positions")
        if ring[0] != ring[-1]:
            raise ValueError("polygon rings must be closed")
        for position in ring:
            if not isinstance(position, list) or len(position) != 2:
                raise ValueError("polygon positions must be [longitude, latitude]")
            longitude, latitude = position
            if not isinstance(longitude, int | float) or not isinstance(latitude, int | float):
                raise ValueError("polygon coordinates must be numeric")
            if not -180 <= float(longitude) <= 180:
                raise ValueError("longitude is out of range")
            if not -90 <= float(latitude) <= 90:
                raise ValueError("latitude is out of range")
            if not (
                THAILAND_WEST <= float(longitude) <= THAILAND_EAST
                and THAILAND_SOUTH <= float(latitude) <= THAILAND_NORTH
            ):
                raise ValueError("coordinates must stay within the approximate Thailand service bounds")

    if shape is not None:
        polygon = shape(geometry)
        if polygon.is_empty:
            raise ValueError("polygon must not be empty")
        if not polygon.is_valid:
            raise ValueError("polygon must not self-intersect")
        if polygon.area <= 0:
            raise ValueError("polygon area must be greater than zero")
    else:
        if _has_self_intersection(exterior):
            raise ValueError("polygon must not self-intersect")
        if _shoelace_area(exterior) <= 0:
            raise ValueError("polygon area must be greater than zero")
    if _box_cells(exterior, 0) * _box_cells(exterior, 1) > MAX_MEASUREMENT_CELLS:
        raise ValueError("field is too large to measure")
    return GeometryValidationResult(geometry=geometry)


def _box_cells(ring: list[Any], axis: int) -> int:
    values = [Decimal(str(position[axis])) for position in ring]
    return int(((max(values) - min(values)) / MEASUREMENT_CELL_DEGREES).to_integral_value(rounding=ROUND_CEILING))


def _shoelace_area(ring: list[list[float]]) -> float:
    total = 0.0
    for index in range(len(ring) - 1):
        x1, y1 = ring[index]
        x2, y2 = ring[index + 1]
        total += (float(x1) * float(y2)) - (float(x2) * float(y1))
    return abs(total) / 2


def _has_self_intersection(ring: list[list[float]]) -> bool:
    segments = list(zip(ring[:-1], ring[1:]))
    for left_index, left in enumerate(segments):
        for right_index, right in enumerate(segments):
            if right_index <= left_index:
                continue
            if abs(left_index - right_index) == 1:
                continue
            if left_index == 0 and right_index == len(segments) - 1:
                continue
            if _segments_intersect(left[0], left[1], right[0], right[1]):
                return True
    return False


def _segments_intersect(a: list[float], b: list[float], c: list[float], d: list[float]) -> bool:
    def orientation(p: list[float], q: list[float], r: list[float]) -> float:
        return (float(q[1]) - float(p[1])) * (float(r[0]) - float(q[0])) - (
            float(q[0]) - float(p[0])
        ) * (float(r[1]) - float(q[1]))

    o1 = orientation(a, b, c)
    o2 = orientation(a, b, d)
    o3 = orientation(c, d, a)
    o4 = orientation(c, d, b)
    return (o1 > 0) != (o2 > 0) and (o3 > 0) != (o4 > 0)
