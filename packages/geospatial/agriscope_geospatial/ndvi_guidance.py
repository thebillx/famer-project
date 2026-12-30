"""Plain-language guidance for NDVI values and NDVI comparisons.

Every NDVI band and every comparison outcome maps to one fixed Thai message for
farmers. The messages describe greenness only. They never name a disease, pest,
nutrient problem or flooding, and never recommend a chemical. Insufficient data
never maps to a normal or positive message.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Literal

GUIDANCE_POLICY_VERSION = "agriscope-ndvi-guidance-v1"

# Field-mean NDVI band edges, matching the map legend (0.2 / 0.4 / 0.6 / 0.8+).
# Each band is half-open: lower <= value < upper.
BAND_EDGES = (0.2, 0.4, 0.6)

# A field-mean change smaller than this, in either direction, is read as "about the same".
STABLE_TOLERANCE = 0.03

GuidanceTone = Literal["positive", "neutral", "watch", "insufficient"]
LevelCode = Literal["VERY_LOW", "LOW", "MODERATE", "HIGH"]
ChangeCode = Literal["INSPECT", "UNCONFIRMED", "DECREASED", "STABLE", "INCREASED", "NOT_ASSESSABLE"]

CAUTION = "ดาวเทียมบอกได้แค่ความเขียว ไม่บอกสาเหตุ ควรดูแปลงจริงก่อนตัดสินใจ"


@dataclass(frozen=True)
class NdviGuidance:
    code: str
    tone: GuidanceTone
    title: str
    meaning: str
    actions: tuple[str, ...]
    caution: str = CAUTION
    policy_version: str = GUIDANCE_POLICY_VERSION


_LEVELS: dict[str, NdviGuidance] = {
    "VERY_LOW": NdviGuidance(
        code="VERY_LOW",
        tone="watch",
        title="แทบไม่มีพืชเขียว",
        meaning="อาจเป็นดินโล่ง เพิ่งไถ หรือเพิ่งเก็บเกี่ยว",
        actions=("ถ้าช่วงนี้ควรมีพืช ให้ไปดูแปลง",),
    ),
    "LOW": NdviGuidance(
        code="LOW",
        tone="neutral",
        title="พืชเขียวน้อย",
        meaning="พบได้ตอนพืชยังเล็ก หรือต้นขึ้นไม่เต็มแปลง",
        actions=("ถ้าพืชยังเล็ก ถือว่าปกติ",),
    ),
    "MODERATE": NdviGuidance(
        code="MODERATE",
        tone="neutral",
        title="พืชเขียวปานกลาง",
        meaning="พบได้ตอนพืชกำลังโต",
        actions=("ดูแลตามปกติ แล้วดูค่าครั้งหน้า",),
    ),
    "HIGH": NdviGuidance(
        code="HIGH",
        tone="positive",
        title="พืชเขียวดี",
        meaning="พืชเขียวและคลุมดินได้ดี",
        actions=("ดูแลตามปกติ",),
    ),
}

_CHANGES: dict[str, NdviGuidance] = {
    "INSPECT": NdviGuidance(
        code="INSPECT",
        tone="watch",
        title="มีจุดที่เขียวลดลงชัด",
        meaning="บางบริเวณเขียวน้อยลงมากเมื่อเทียบกับครั้งก่อน",
        actions=(
            "ไปดูจุดที่ไฮไลต์ก่อน",
            "ถ้าเพิ่งเก็บเกี่ยวหรือไถ ถือว่าปกติ",
        ),
    ),
    "UNCONFIRMED": NdviGuidance(
        code="UNCONFIRMED",
        tone="insufficient",
        title="รอภาพถัดไปยืนยัน",
        meaning="เขียวน้อยลงมากเกือบทั้งส่วนที่วัดได้ในครั้งเดียว ภาพอาจไม่ชัด หรือแปลงเพิ่งเก็บเกี่ยวหรือไถ",
        actions=("ถ้าไม่ได้เพิ่งเก็บเกี่ยวหรือไถ ไปดูแปลงได้เลย",),
    ),
    "DECREASED": NdviGuidance(
        code="DECREASED",
        tone="watch",
        title="เขียวลดลงเล็กน้อย",
        meaning="ลดลงทั้งแปลงเล็กน้อย ยังไม่มีจุดที่ต้องไปดู",
        actions=("ดูค่าครั้งหน้า ถ้ายังลดลง ให้ไปดูแปลง",),
    ),
    "STABLE": NdviGuidance(
        code="STABLE",
        tone="neutral",
        title="เขียวเท่าเดิม",
        meaning="เปลี่ยนน้อยมาก ไม่ถึง 0.03",
        actions=("ดูแลตามปกติ",),
    ),
    "INCREASED": NdviGuidance(
        code="INCREASED",
        tone="positive",
        title="เขียวขึ้น",
        meaning="พืชเขียวมากขึ้นกว่าครั้งก่อน",
        actions=("ดูแลตามปกติ",),
    ),
    "NOT_ASSESSABLE": NdviGuidance(
        code="NOT_ASSESSABLE",
        tone="insufficient",
        title="ยังเทียบไม่ได้",
        meaning="ภาพสองครั้งนี้ยังนำมาเทียบกันไม่ได้ จึงยังบอกไม่ได้ว่าแปลงเป็นอย่างไร",
        actions=("รอภาพครั้งหน้า หรือไปดูแปลงเอง",),
    ),
}


def _require_ndvi(value: float, name: str) -> float:
    number = float(value)
    if not math.isfinite(number) or not -1.0 <= number <= 1.0:
        raise ValueError(f"{name} must be a finite NDVI value in [-1, 1]")
    return number


def ndvi_level_code(ndvi_mean: float) -> LevelCode:
    value = _require_ndvi(ndvi_mean, "ndvi_mean")
    low, moderate, high = BAND_EDGES
    if value < low:
        return "VERY_LOW"
    if value < moderate:
        return "LOW"
    if value < high:
        return "MODERATE"
    return "HIGH"


def ndvi_level_guidance(ndvi_mean: float) -> NdviGuidance:
    """Guidance for one field-mean NDVI value."""

    return _LEVELS[ndvi_level_code(ndvi_mean)]


def ndvi_change_code(
    *,
    assessable: bool,
    changed_area_sqm: float | None,
    ndvi_delta: float | None,
) -> ChangeCode:
    if not assessable or changed_area_sqm is None or ndvi_delta is None:
        return "NOT_ASSESSABLE"
    area = float(changed_area_sqm)
    delta = float(ndvi_delta)
    if not math.isfinite(area) or area < 0 or not math.isfinite(delta) or not -2.0 <= delta <= 2.0:
        return "NOT_ASSESSABLE"
    if area > 0:
        return "INSPECT"
    if delta <= -STABLE_TOLERANCE:
        return "DECREASED"
    if delta >= STABLE_TOLERANCE:
        return "INCREASED"
    return "STABLE"


def ndvi_change_guidance(
    *,
    assessable: bool,
    changed_area_sqm: float | None,
    ndvi_delta: float | None,
) -> NdviGuidance:
    """Guidance for one comparison between two dates of the same field."""

    return _CHANGES[
        ndvi_change_code(
            assessable=assessable,
            changed_area_sqm=changed_area_sqm,
            ndvi_delta=ndvi_delta,
        )
    ]


def overview_change_guidance(
    *,
    status: str,
    ndvi_delta: float | None,
) -> NdviGuidance | None:
    """Comparison guidance for a farm-overview status; None when there is no comparison yet."""

    if status == "NEEDS_INSPECTION":
        return _CHANGES["INSPECT"]
    if status == "AWAITING_CONFIRMATION":
        return _CHANGES["UNCONFIRMED"]
    if status == "MEASURED":
        # MEASURED means no drop large enough for a visit (ADR-0020), so only the mean speaks.
        return ndvi_change_guidance(assessable=True, changed_area_sqm=0.0, ndvi_delta=ndvi_delta)
    if status == "NOT_ASSESSABLE":
        return _CHANGES["NOT_ASSESSABLE"]
    return None


def all_guidance() -> tuple[NdviGuidance, ...]:
    """Every fixed message, for language-policy tests."""

    return (*_LEVELS.values(), *_CHANGES.values())
