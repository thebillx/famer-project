"""Idempotent local demo data seeding.

This module is deliberately unavailable in production. The default sample is two archived
real Sentinel-2 dates of one field at Mae Hia.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from uuid import UUID

from sqlalchemy import select, update

from apps.api.agriscope_api.core.config import AppEnvironment, SettingsSnapshot
from apps.api.agriscope_api.core.security import PasswordHasher, Role
from apps.api.agriscope_api.db.models import Farm, Field, FieldAcquisition, Membership, Organization, User
from apps.api.agriscope_api.repositories.base import TenantScope
from apps.api.agriscope_api.repositories.satellite import SatelliteRepository
from apps.api.agriscope_api.services.farms import FarmService
from apps.api.agriscope_api.services.satellite import OBSERVATION_ANALYSIS_VERSION
from packages.geospatial.agriscope_geospatial.field_geometry import geometry_fingerprint


DEMO_EMAIL = "demo@agriscope.local"
DEMO_PASSWORD = "DemoPass12345"
DEMO_DISPLAY_NAME = "ผู้ใช้สาธิต"
DEMO_ORGANIZATION_NAME = "AgriScope Demo"
DEMO_ORGANIZATION_SLUG = "agriscope-demo"
LEGACY_SYNTHETIC_FARM_NAME = "สวนสาธิตเชียงใหม่ · ข้อมูลจำลอง"
DEMO_PROVINCE = "เชียงใหม่"

REAL_DEMO_FARM_NAME = "พื้นที่สาธิตแม่เหียะ · Sentinel-2 จริง"
REAL_DEMO_FIELD_NAME = "แปลงตัวอย่างแม่เหียะ"
# Earlier name of the same demo field; a seeded database is renamed in place, keeping its rows.
LEGACY_REAL_DEMO_FIELD_NAMES = ("หน้าต่างวิเคราะห์แม่เหียะ A · ไม่ใช่ขอบเขตกรรมสิทธิ์",)
REAL_DEMO_REFERENCE_LABEL = "พื้นที่วิจัย/สาธิตการเกษตรแม่เหียะ มหาวิทยาลัยเชียงใหม่"
REAL_DEMO_REFERENCE_URL = "https://www.cmu.ac.th/th/faculty/agriculture/service"
REAL_DEMO_COORDINATE_REFERENCE = "18°45′56.66″N 98°55′40.13″E (published research-site coordinate)"
REAL_DEMO_SAMPLE_DIR = Path(__file__).resolve().parent / "demo_data" / "mae-hia"
# The two archived Sentinel-2B scenes also shown on Home: date, acquisition start, cloud %, item id.
REAL_DEMO_SAMPLES = (
    (
        "2025-02-02",
        datetime(2025, 2, 2, 3, 48, 59, 24000, tzinfo=UTC),
        0.0,
        "S2B_MSIL2A_20250202T034859_N0511_R104_T47QMA_20250202T060858",
    ),
    (
        "2025-02-12",
        datetime(2025, 2, 12, 3, 47, 59, 24000, tzinfo=UTC),
        0.00106,
        "S2B_MSIL2A_20250212T034759_N0511_R104_T47QMA_20250212T061706",
    ),
)
REAL_DEMO_PRIVACY_NOTE = "analysis window only; not a cadastral boundary or ownership claim"
REAL_DEMO_CACHE_METADATA = {
    "demo_cached_real": True,
    "demo_privacy_note": REAL_DEMO_PRIVACY_NOTE,
    "demo_reference_label": REAL_DEMO_REFERENCE_LABEL,
    "demo_reference_url": REAL_DEMO_REFERENCE_URL,
}


@dataclass(frozen=True)
class DemoFieldSpec:
    key: str
    name: str
    geometry: dict
    legacy_names: tuple[str, ...] = ()


@dataclass(frozen=True)
class DemoSeedResult:
    user_id: str
    organization_id: str
    farm_id: str
    field_ids: tuple[str, ...]


@dataclass(frozen=True)
class RealDemoTarget:
    user_id: UUID
    organization_id: UUID
    farm_id: UUID
    field_id: UUID


# One visible field beside the published research-site coordinate, traced on the 10 m Sentinel-2
# photo along the inner edge of the track around it. About 24 rai, good to roughly one pixel.
# This is deliberately not copied from a title deed, parcel map, or ownership dataset.
REAL_DEMO_GEOMETRY = {
    "type": "Polygon",
    "coordinates": [
        [
            [98.926337, 18.764157],
            [98.928035, 18.765513],
            [98.927163, 18.766642],
            [98.925343, 18.765351],
            [98.926337, 18.764157],
        ]
    ],
}


REAL_DEMO_FIELD_SPEC = DemoFieldSpec(
    key="real-mae-hia",
    name=REAL_DEMO_FIELD_NAME,
    geometry=REAL_DEMO_GEOMETRY,
    legacy_names=LEGACY_REAL_DEMO_FIELD_NAMES,
)


async def _ensure_identity(session) -> tuple[User, Organization]:
    hasher = PasswordHasher()

    user = (
        await session.execute(select(User).where(User.email == DEMO_EMAIL))
    ).scalar_one_or_none()
    if user is None:
        user = User(
            email=DEMO_EMAIL,
            password_hash=hasher.hash(DEMO_PASSWORD),
            display_name=DEMO_DISPLAY_NAME,
            status="active",
        )
        session.add(user)
        await session.flush()
    else:
        user.password_hash = hasher.hash(DEMO_PASSWORD)
        user.display_name = DEMO_DISPLAY_NAME
        user.status = "active"

    organization = (
        await session.execute(
            select(Organization).where(Organization.slug == DEMO_ORGANIZATION_SLUG)
        )
    ).scalar_one_or_none()
    if organization is None:
        organization = Organization(
            name=DEMO_ORGANIZATION_NAME,
            slug=DEMO_ORGANIZATION_SLUG,
            status="active",
            default_locale="th",
            default_timezone="Asia/Bangkok",
        )
        session.add(organization)
        await session.flush()
    else:
        organization.name = DEMO_ORGANIZATION_NAME
        organization.status = "active"

    membership = (
        await session.execute(
            select(Membership).where(
                Membership.organization_id == organization.id,
                Membership.user_id == user.id,
            )
        )
    ).scalar_one_or_none()
    if membership is None:
        membership = Membership(
            organization_id=organization.id,
            user_id=user.id,
            role=Role.ORGANIZATION_OWNER.value,
            status="active",
            joined_at=datetime.now(UTC),
        )
        session.add(membership)
    else:
        membership.role = Role.ORGANIZATION_OWNER.value
        membership.status = "active"
        if membership.joined_at is None:
            membership.joined_at = datetime.now(UTC)
    await session.flush()
    return user, organization


async def _ensure_field(session, *, user: User, farm: Farm, spec: DemoFieldSpec):
    """Return the demo field with exactly this outline.

    A stored observation belongs to the outline it was measured for. A demo field with another
    outline is therefore taken off the list, with its rows kept, instead of being redrawn under
    observations that no longer match it.
    """
    service = FarmService(session)
    existing_ids = (
        await session.execute(
            select(Field.id)
            .where(
                Field.farm_id == farm.id,
                Field.name.in_((spec.name, *spec.legacy_names)),
                Field.status == "active",
            )
            .order_by(Field.created_at)
        )
    ).scalars().all()
    wanted = geometry_fingerprint(spec.geometry)
    current = None
    for field_id in existing_ids:
        field = await service.get_field(user_id=user.id, field_id=field_id)
        if current is None and geometry_fingerprint(field.geometry) == wanted:
            current = field
        else:
            await service.delete_field(user_id=user.id, field_id=field_id)
    if current is not None and current.name != spec.name:
        # Same outline, older name: rename only, so its stored observations stay attached.
        current = await service.update_field(user_id=user.id, field_id=current.id, name=spec.name, geometry=None)
    return current or await service.create_field(
        user_id=user.id,
        farm_id=farm.id,
        name=spec.name,
        geometry=spec.geometry,
    )


async def ensure_real_demo_target(session, settings: SettingsSnapshot) -> RealDemoTarget:
    """Create or refresh the privacy-safe real-Sentinel demo analysis window."""

    if settings.app_env == AppEnvironment.PRODUCTION.value:
        raise RuntimeError("Real demo prefetch is forbidden when APP_ENV=production")

    user, organization = await _ensure_identity(session)
    farm = (
        await session.execute(
            select(Farm).where(
                Farm.organization_id == organization.id,
                Farm.name == REAL_DEMO_FARM_NAME,
            )
        )
    ).scalars().first()
    if farm is None:
        farm = Farm(
            organization_id=organization.id,
            owner_user_id=user.id,
            name=REAL_DEMO_FARM_NAME,
            province=DEMO_PROVINCE,
            status="active",
        )
        session.add(farm)
        await session.flush()
    else:
        farm.owner_user_id = user.id
        farm.province = DEMO_PROVINCE
        farm.status = "active"

    field = await _ensure_field(
        session,
        user=user,
        farm=farm,
        spec=REAL_DEMO_FIELD_SPEC,
    )
    await session.flush()
    return RealDemoTarget(
        user_id=user.id,
        organization_id=organization.id,
        farm_id=farm.id,
        field_id=field.id,
    )


async def mark_cached_real(session, observation_id: UUID) -> None:
    """Label a stored observation as cached evidence, so the app never asks a provider for it."""
    acquisition = await session.get(FieldAcquisition, observation_id)
    acquisition.provider_metadata = {
        **(acquisition.provider_metadata or {}),
        **REAL_DEMO_CACHE_METADATA,
    }
    await session.flush()


async def seed_demo(session, settings: SettingsSnapshot) -> DemoSeedResult:
    """Seed the Mae Hia window with its two archived real Sentinel-2 dates. Needs no provider."""
    import numpy as np
    from rasterio.features import geometry_mask
    from rasterio.io import MemoryFile

    if settings.app_env == AppEnvironment.PRODUCTION.value:
        raise RuntimeError("Demo seeding is forbidden when APP_ENV=production")

    target = await ensure_real_demo_target(session, settings)
    # Earlier versions seeded a synthetic farm. Take it off the farm list; its rows stay in place.
    await session.execute(
        update(Farm)
        .where(
            Farm.organization_id == target.organization_id,
            Farm.name == LEGACY_SYNTHETIC_FARM_NAME,
            Farm.status == "active",
        )
        .values(status="deleted")
    )
    satellite = SatelliteRepository(
        session,
        TenantScope(
            organization_id=target.organization_id,
            user_id=target.user_id,
            role=Role.ORGANIZATION_OWNER.value,
        ),
    )
    geometry_hash = geometry_fingerprint(REAL_DEMO_GEOMETRY)
    for date, acquired_at, cloud, item_id in REAL_DEMO_SAMPLES:
        raster_tiff = (REAL_DEMO_SAMPLE_DIR / f"{date}-ndvi.tif").read_bytes()
        with MemoryFile(raster_tiff) as memory, memory.open() as dataset:
            values, valid = dataset.read(1), dataset.read(2) > 0.5
            bounds, crs = list(dataset.bounds), dataset.crs.to_string()
            inside = geometry_mask(
                [REAL_DEMO_GEOMETRY], out_shape=valid.shape, transform=dataset.transform, invert=True
            )
        valid &= inside
        measured = values[valid].astype(np.float64)
        observation, _ = await satellite.insert_historical_observation(
            field_id=target.field_id,
            provider="cdse_stac",
            collection="sentinel-2-l2a",
            provider_item_id=item_id,
            acquired_at=acquired_at,
            cloud_cover_percent=cloud,
            discovered_at=datetime.now(UTC),
            geometry_hash=geometry_hash,
            provider_metadata={
                "geometry_hash": geometry_hash,
                **REAL_DEMO_CACHE_METADATA,
            },
        )
        # A history search may have found this scene before it was bundled.
        await mark_cached_real(session, observation.id)
        await satellite.upsert_analysis(
            observation=observation,
            algorithm_version=OBSERVATION_ANALYSIS_VERSION,
            geometry_hash=geometry_hash,
            ndvi_mean=float(measured.mean()),
            ndvi_min=float(measured.min()),
            ndvi_max=float(measured.max()),
            ndvi_stddev=float(measured.std()),
            sample_count=int(inside.sum()),
            valid_sample_count=int(valid.sum()),
            valid_pixel_ratio=float(valid.sum() / inside.sum()),
            raster_tiff=raster_tiff,
            raster_crs=crs,
            raster_bounds=bounds,
            raster_width=values.shape[1],
            raster_height=values.shape[0],
        )
    await session.flush()
    return DemoSeedResult(
        user_id=str(target.user_id),
        organization_id=str(target.organization_id),
        farm_id=str(target.farm_id),
        field_ids=(str(target.field_id),),
    )
