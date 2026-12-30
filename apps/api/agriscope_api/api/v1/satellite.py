"""Satellite metadata API routes."""

from __future__ import annotations

from contextlib import asynccontextmanager
from datetime import UTC, date, datetime, time, timedelta
from typing import Annotated, Any, Literal, TypeAlias

from packages.geospatial.agriscope_geospatial.inspection_rule import worth_a_visit
from packages.geospatial.agriscope_geospatial.ndvi_guidance import (
    NdviGuidance,
    ndvi_change_guidance,
    ndvi_level_guidance,
)

PREVIEW_BOUNDS_HEADER = "X-Preview-Bounds"

try:
    from fastapi import APIRouter, Depends, Request, Response
    from pydantic import BaseModel, ConfigDict, Field, model_validator
except Exception:  # pragma: no cover
    APIRouter = None  # type: ignore[assignment]
    Depends = None  # type: ignore[assignment]
    Request = object  # type: ignore[assignment]
    Response = object  # type: ignore[assignment]

    class BaseModel:  # type: ignore[no-redef]
        pass

    class ConfigDict(dict):  # type: ignore[no-redef]
        pass

    def model_validator(*args, **kwargs):  # type: ignore[no-untyped-def]
        return lambda function: function

    def Field(*args, **kwargs):  # type: ignore[no-untyped-def]
        return None


class SatelliteAcquisitionResponse(BaseModel):
    provider: str
    collection: str
    item_id: str
    acquired_at: datetime
    cloud_cover_percent: float | None


class SatelliteAvailableResponse(BaseModel):
    field_id: str
    status: Literal["available"]
    acquisition: SatelliteAcquisitionResponse
    searched_at: datetime
    message_th: str


class SatelliteNotSearchedResponse(BaseModel):
    field_id: str
    status: Literal["not_searched"]
    acquisition: None
    searched_at: None
    message_th: str


class SatelliteEmptySearchResponse(BaseModel):
    field_id: str
    status: Literal["no_data", "temporarily_unavailable"]
    acquisition: None
    searched_at: datetime
    message_th: str


class NdviGuidanceResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: Literal[
        "VERY_LOW", "LOW", "MODERATE", "HIGH",
        "INSPECT", "UNCONFIRMED", "DECREASED", "STABLE", "INCREASED", "NOT_ASSESSABLE",
    ]
    tone: Literal["positive", "neutral", "watch", "insufficient"]
    title: Annotated[str, Field(min_length=1)]
    meaning: Annotated[str, Field(min_length=1)]
    actions: Annotated[list[Annotated[str, Field(min_length=1)]], Field(min_length=1)]
    caution: Annotated[str, Field(min_length=1)]
    policy_version: Literal["agriscope-ndvi-guidance-v1"]


def _guidance_response(guidance: NdviGuidance) -> NdviGuidanceResponse:
    return NdviGuidanceResponse(
        code=guidance.code,
        tone=guidance.tone,
        title=guidance.title,
        meaning=guidance.meaning,
        actions=list(guidance.actions),
        caution=guidance.caution,
        policy_version=guidance.policy_version,
    )


class SatelliteNdviSummaryResponse(BaseModel):
    field_id: str
    acquired_at: datetime
    period_basis: Literal["utc_day"] = "utc_day"
    algorithm_version: Literal["agriscope-ndvi-summary-v1"]
    ndvi_mean: float
    ndvi_min: float
    ndvi_max: float
    ndvi_stddev: float
    sample_count: int
    valid_sample_count: int
    valid_pixel_ratio: float
    comparison: "SatelliteNdviComparisonResponse | None"
    comparison_status: Literal["NOT_ASSESSABLE"]
    comparison_reason: Literal[
        "NO_PREVIOUS_OBSERVATION", "COMMON_SPATIAL_SUPPORT_NOT_PROVEN"
    ]
    guidance: NdviGuidanceResponse


class SatelliteNdviComparisonResponse(BaseModel):
    previous_acquired_at: datetime
    previous_ndvi_mean: float
    ndvi_mean_delta: float
    direction: Literal["increased", "decreased", "unchanged"]


class ObservationResponse(BaseModel):
    observation_id: str
    field_id: str
    acquired_at: datetime
    cloud_percent: float | None
    source: str
    status: Literal["USABLE", "POOR_QUALITY", "UNAVAILABLE"]
    imagery_available: bool
    geometry_hash: str | None
    analysis_eligible: bool
    analysis_ready: bool
    comparison_eligible: bool


class ObservationNdviSummaryResponse(BaseModel):
    observation_id: str
    field_id: str
    acquired_at: datetime
    algorithm_version: str
    geometry_hash: str
    analysis_eligible: bool
    analysis_ready: bool
    assessable: bool
    ndvi_mean: float
    ndvi_min: float
    ndvi_max: float
    ndvi_stddev: float
    sample_count: int
    valid_sample_count: int
    valid_pixel_ratio: float
    guidance: NdviGuidanceResponse | None


class ObservationRasterResponse(BaseModel):
    observation_id: str
    field_id: str
    acquired_at: datetime
    algorithm_version: str
    geometry_hash: str
    crs: str
    bounds: list[float]
    width: int
    height: int
    nodata: float
    value_min: float
    value_max: float
    valid_pixel_ratio: float
    image_url: str


class ComparisonSupportResponse(BaseModel):
    common_valid_pixel_count: int
    field_grid_pixel_count: int
    common_support_ratio: float
    minimum_required_ratio: float
    policy_version: str
    denominator: Literal["FIELD_GRID_PIXEL_CENTERS"]
    reason: Literal[
        "SUFFICIENT_COMMON_SUPPORT", "NO_COMMON_SUPPORT", "BELOW_MINIMUM_COMMON_SUPPORT"
    ]


class ChangeResponse(BaseModel):
    field_id: str
    before_observation_id: str
    after_observation_id: str
    algorithm_version: str
    geometry_hash: str
    before_observation_ndvi_mean: float
    after_observation_ndvi_mean: float
    before_ndvi: float | None
    after_ndvi: float | None
    ndvi_delta: float | None
    changed_area_sqm: float | None
    changed_area_rai: float | None
    threshold: float
    highlight_semantics: Literal["NDVI_DECREASE_AT_OR_BELOW_THRESHOLD"]
    status: Literal["USABLE", "NOT_ASSESSABLE"]
    support: ComparisonSupportResponse
    geometry: dict[str, Any] | None
    guidance: NdviGuidanceResponse | None


class BackfillRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    start_at: datetime | None = None
    end_at: datetime | None = None
    start_date: date | None = None
    end_date: date | None = None

    @model_validator(mode="after")
    def validate_range_aliases(self):
        has_timestamps = self.start_at is not None or self.end_at is not None
        has_dates = self.start_date is not None or self.end_date is not None
        if has_timestamps and has_dates:
            raise ValueError("use either start_date/end_date or start_at/end_at")
        if has_timestamps:
            if self.start_at is None or self.end_at is None:
                raise ValueError("start_at and end_at are required together")
            if self.start_at.tzinfo is None or self.end_at.tzinfo is None:
                raise ValueError("start_at and end_at must include a timezone")
            if self.start_at.utcoffset() is None or self.end_at.utcoffset() is None:
                raise ValueError("start_at and end_at must include a timezone")
            if self.start_at > self.end_at:
                raise ValueError("start_at must not be after end_at")
            if self.end_at - self.start_at > timedelta(days=730):
                raise ValueError("backfill range exceeds 730 days")
            return self
        if self.start_date is None or self.end_date is None:
            raise ValueError("start_date and end_date are required together")
        if self.start_date > self.end_date:
            raise ValueError("start_date must not be after end_date")
        if self.end_date - self.start_date > timedelta(days=730):
            raise ValueError("backfill range exceeds 730 days")
        self.start_at = datetime.combine(self.start_date, time.min, tzinfo=UTC)
        self.end_at = datetime.combine(self.end_date, time.max, tzinfo=UTC)
        return self


class BackfillReceiptResponse(BaseModel):
    id: str
    field_id: str
    start_at: datetime
    end_at: datetime
    status: Literal["COMPLETED"]
    pages_discovered: int
    catalog_found_count: int
    persisted_count: int
    rejected_count: int
    no_history_reason: str | None
    started_at: datetime
    completed_at: datetime


SatelliteLatestResponse: TypeAlias = Annotated[
    SatelliteAvailableResponse | SatelliteNotSearchedResponse | SatelliteEmptySearchResponse,
    Field(discriminator="status"),
]
SatelliteSearchResponse: TypeAlias = Annotated[
    SatelliteAvailableResponse | SatelliteEmptySearchResponse,
    Field(discriminator="status"),
]


router = APIRouter(prefix="/fields", tags=["satellite"]) if APIRouter else None


if router:
    from uuid import UUID

    from apps.api.agriscope_api.core.csrf import validate_csrf
    from apps.api.agriscope_api.core.rate_limit import RateLimitBucket, enforce_rate_limit
    from apps.api.agriscope_api.core.security import Role
    from apps.api.agriscope_api.dependencies.auth import (
        get_active_membership,
        get_current_user,
        require_minimum_role,
    )
    from apps.api.agriscope_api.dependencies.runtime import get_db_session, get_settings
    from apps.api.agriscope_api.services.observation_history import ObservationHistoryService
    from apps.api.agriscope_api.services.satellite import AnalysisNotCached, SatelliteService, cloud_decimal_to_float

    @asynccontextmanager
    async def _provider_work(request: Request, session, user_id, field_id, settings):
        """Spend the provider budget, then wait for a slot without holding a database connection."""
        enforce_rate_limit(request, [
            RateLimitBucket("satellite-subject", str(user_id), settings.rate_limit_satellite_subject),
            RateLimitBucket("satellite-field", f"{user_id}:{field_id}", settings.rate_limit_satellite_field),
        ])
        request.app.state.daily_rate_limiter.check([
            RateLimitBucket("satellite-daily-subject", str(user_id), settings.rate_limit_satellite_daily_subject),
        ])
        # Only reads came before this, so ending the transaction just returns its connection.
        await session.commit()
        async with request.app.state.provider_slots:
            yield

    async def _cached_first(request: Request, session, user_id, field_id, settings, read):
        """Serve from stored analysis under the read budget; only a cache miss spends the provider budget."""
        enforce_rate_limit(request, [
            RateLimitBucket("satellite-read-subject", str(user_id), settings.rate_limit_satellite_read_subject),
            RateLimitBucket("satellite-read-field", f"{user_id}:{field_id}", settings.rate_limit_satellite_read_field),
        ])
        try:
            return await read(True)
        except AnalysisNotCached:
            async with _provider_work(request, session, user_id, field_id, settings):
                return await read(False)

    @router.get("/{field_id}/observations", response_model=list[ObservationResponse])
    async def list_observations(field_id: UUID, request: Request,
        session=Depends(get_db_session), settings=Depends(get_settings)) -> list[ObservationResponse]:
        user = await get_current_user(request, session)
        rows = await SatelliteService(session, settings).list_observations(user_id=user.id, field_id=field_id)
        return [ObservationResponse(**{**row.__dict__, "observation_id": str(row.observation_id), "field_id": str(row.field_id)}) for row in rows]

    def _backfill_receipt_response(receipt) -> BackfillReceiptResponse:
        return BackfillReceiptResponse(
            id=str(receipt.id),
            field_id=str(receipt.field_id),
            start_at=receipt.start_at,
            end_at=receipt.end_at,
            status="COMPLETED",
            pages_discovered=receipt.pages_discovered,
            catalog_found_count=receipt.catalog_found_count,
            persisted_count=receipt.persisted_count,
            rejected_count=receipt.rejected_count,
            no_history_reason=receipt.no_history_reason,
            started_at=receipt.started_at,
            completed_at=receipt.completed_at,
        )

    @router.post(
        "/{field_id}/observations/backfill",
        response_model=BackfillReceiptResponse,
    )
    async def backfill_observations(
        field_id: UUID,
        payload: BackfillRequest,
        request: Request,
        session=Depends(get_db_session),
        settings=Depends(get_settings),
    ) -> BackfillReceiptResponse:
        user = await get_current_user(request, session)
        validate_csrf(request)
        service = SatelliteService(session, settings)
        field = await service.get_authorized_field(user_id=user.id, field_id=field_id)
        membership = await get_active_membership(session, user, field.organization_id)
        require_minimum_role(membership, Role.FIELD_MANAGER)
        async with _provider_work(request, session, user.id, field.id, settings):
            result = await ObservationHistoryService(
                session,
                settings,
                provider=getattr(request.app.state, "cdse_stac_provider", None),
            ).run_backfill(
                user_id=user.id,
                field_id=field_id,
                start_at=payload.start_at,
                end_at=payload.end_at,
            )
        return _backfill_receipt_response(result.receipt)

    @router.get(
        "/{field_id}/observations/backfill/{receipt_id}",
        response_model=BackfillReceiptResponse,
    )
    async def get_backfill_receipt(
        field_id: UUID,
        receipt_id: UUID,
        request: Request,
        session=Depends(get_db_session),
        settings=Depends(get_settings),
    ) -> BackfillReceiptResponse:
        user = await get_current_user(request, session)
        receipt = await ObservationHistoryService(session, settings).get_receipt(
            user_id=user.id,
            field_id=field_id,
            receipt_id=receipt_id,
        )
        return _backfill_receipt_response(receipt)

    @router.get("/{field_id}/observations/{observation_id}/preview", response_class=Response,
        responses={200: {"content": {"image/png": {}}}})
    async def get_observation_preview(field_id: UUID, observation_id: UUID, request: Request,
        view: Literal["field", "context"] = "field",
        session=Depends(get_db_session), settings=Depends(get_settings)) -> Response:
        user = await get_current_user(request, session)
        service = SatelliteService(session, settings, process_provider=getattr(request.app.state, "cdse_process_provider", None))
        field = await service.get_authorized_field(user_id=user.id, field_id=field_id)
        async with _provider_work(request, session, user.id, field.id, settings):
            value = await service.get_observation_preview(user_id=user.id, field_id=field_id, observation_id=observation_id,
                authorized_field=field, view=view)
        headers = {"Cache-Control": "private, no-store", "Content-Disposition": 'inline; filename="observation-preview.png"', "X-Content-Type-Options": "nosniff"}
        if value.bounds is not None:
            headers[PREVIEW_BOUNDS_HEADER] = ",".join(f"{coordinate:.6f}" for coordinate in value.bounds)
        return Response(content=value.image_png, media_type="image/png", headers=headers)

    @router.get("/{field_id}/observations/{observation_id}/ndvi-summary", response_model=ObservationNdviSummaryResponse)
    async def get_observation_ndvi(field_id: UUID, observation_id: UUID, request: Request,
        response: Response, session=Depends(get_db_session), settings=Depends(get_settings)) -> ObservationNdviSummaryResponse:
        user = await get_current_user(request, session)
        service = SatelliteService(session, settings, process_provider=getattr(request.app.state, "cdse_process_provider", None))
        field = await service.get_authorized_field(user_id=user.id, field_id=field_id)
        value, synthetic_demo = await _cached_first(request, session, user.id, field.id, settings, lambda cached_only: service.get_observation_analysis_with_demo_flag(
            user_id=user.id, field_id=field_id, observation_id=observation_id, authorized_field=field, cached_only=cached_only))
        response.headers.update({"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})
        return ObservationNdviSummaryResponse(
            observation_id=str(value.observation_id),
            field_id=str(value.field_id),
            acquired_at=value.acquired_at,
            algorithm_version=value.algorithm_version,
            geometry_hash=value.geometry_hash or "",
            analysis_eligible=True,
            analysis_ready=True,
            assessable=True,
            ndvi_mean=float(value.ndvi_mean),
            ndvi_min=float(value.ndvi_min),
            ndvi_max=float(value.ndvi_max),
            ndvi_stddev=float(value.ndvi_stddev),
            sample_count=value.sample_count,
            valid_sample_count=value.valid_sample_count,
            valid_pixel_ratio=float(value.valid_pixel_ratio),
            # Synthetic demo values are not real measurements, so they get no farmer guidance.
            guidance=None if synthetic_demo else _guidance_response(ndvi_level_guidance(float(value.ndvi_mean))),
        )

    @router.get("/{field_id}/observations/{observation_id}/ndvi-raster", response_model=ObservationRasterResponse)
    async def get_observation_raster(field_id: UUID, observation_id: UUID, request: Request,
        response: Response, session=Depends(get_db_session), settings=Depends(get_settings)) -> ObservationRasterResponse:
        user = await get_current_user(request, session)
        service = SatelliteService(session, settings, process_provider=getattr(request.app.state, "cdse_process_provider", None))
        field = await service.get_authorized_field(user_id=user.id, field_id=field_id)
        value = await _cached_first(request, session, user.id, field.id, settings, lambda cached_only: service.get_observation_raster(
            user_id=user.id, field_id=field_id, observation_id=observation_id, authorized_field=field, cached_only=cached_only))
        response.headers.update({"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})
        return ObservationRasterResponse(
            observation_id=str(value.observation_id),
            field_id=str(value.field_id),
            acquired_at=value.acquired_at,
            algorithm_version=value.algorithm_version,
            geometry_hash=value.geometry_hash,
            crs=value.crs,
            bounds=value.bounds,
            width=value.width,
            height=value.height,
            nodata=value.nodata,
            value_min=value.value_min,
            value_max=value.value_max,
            valid_pixel_ratio=value.valid_pixel_ratio,
            image_url=f"/api/v1/fields/{field_id}/observations/{observation_id}/ndvi-raster/image",
        )

    @router.get("/{field_id}/observations/{observation_id}/ndvi-raster/image", response_class=Response,
        responses={200: {"content": {"image/png": {}}}})
    async def get_observation_raster_image(field_id: UUID, observation_id: UUID, request: Request,
        session=Depends(get_db_session), settings=Depends(get_settings)) -> Response:
        user = await get_current_user(request, session)
        service = SatelliteService(session, settings, process_provider=getattr(request.app.state, "cdse_process_provider", None))
        field = await service.get_authorized_field(user_id=user.id, field_id=field_id)
        value = await _cached_first(request, session, user.id, field.id, settings, lambda cached_only: service.get_observation_raster(
            user_id=user.id, field_id=field_id, observation_id=observation_id, authorized_field=field, cached_only=cached_only))
        return Response(content=value.image_png, media_type="image/png", headers={"Cache-Control": "private, no-store", "Content-Disposition": 'inline; filename="ndvi-raster.png"', "X-Content-Type-Options": "nosniff"})

    @router.get("/{field_id}/change", response_model=ChangeResponse)
    async def get_change(field_id: UUID, before: UUID, after: UUID, request: Request,
        response: Response, session=Depends(get_db_session), settings=Depends(get_settings)) -> ChangeResponse:
        user = await get_current_user(request, session)
        service = SatelliteService(session, settings, process_provider=getattr(request.app.state, "cdse_process_provider", None))
        field = await service.get_authorized_field(user_id=user.id, field_id=field_id)
        value = await _cached_first(request, session, user.id, field.id, settings, lambda cached_only: service.compare(
            user_id=user.id, field_id=field_id, before=before, after=after, cached_only=cached_only))
        response.headers.update({"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})
        fields = {key: item for key, item in value.__dict__.items() if key not in {"synthetic_demo", "changed_cell_count"}}
        return ChangeResponse(
            **{
                **fields,
                "field_id": str(value.field_id),
                "before_observation_id": str(value.before_observation_id),
                "after_observation_id": str(value.after_observation_id),
                "support": ComparisonSupportResponse(**value.support.__dict__),
                "guidance": None if value.synthetic_demo else _guidance_response(
                    ndvi_change_guidance(
                        assessable=value.status == "USABLE",
                        # A drop too small for a visit is not advice to go (ADR-0020).
                        changed_area_sqm=0.0
                        if value.changed_area_sqm is not None
                        and not worth_a_visit(
                            changed_area_sqm=value.changed_area_sqm,
                            changed_cell_count=value.changed_cell_count,
                            field_area_sqm=float(field.area_sqm),
                        )
                        else value.changed_area_sqm,
                        ndvi_delta=value.ndvi_delta,
                    )
                ),
            }
        )

    def _response(result) -> SatelliteLatestResponse:
        field_id = str(result.field_id)
        if (
            result.status == "available"
            and result.acquisition is not None
            and result.searched_at is not None
        ):
            acquisition = SatelliteAcquisitionResponse(
                provider=result.acquisition.provider,
                collection=result.acquisition.collection,
                item_id=result.acquisition.provider_item_id,
                acquired_at=result.acquisition.acquired_at,
                cloud_cover_percent=cloud_decimal_to_float(result.acquisition.cloud_cover_percent),
            )
            return SatelliteAvailableResponse(
                field_id=field_id,
                status="available",
                acquisition=acquisition,
                searched_at=result.searched_at,
                message_th=result.message_th,
            )
        if (
            result.status == "not_searched"
            and result.acquisition is None
            and result.searched_at is None
        ):
            return SatelliteNotSearchedResponse(
                field_id=field_id,
                status="not_searched",
                acquisition=None,
                searched_at=None,
                message_th=result.message_th,
            )
        if (
            result.status in {"no_data", "temporarily_unavailable"}
            and result.acquisition is None
            and result.searched_at is not None
        ):
            return SatelliteEmptySearchResponse(
                field_id=field_id,
                status=result.status,
                acquisition=None,
                searched_at=result.searched_at,
                message_th=result.message_th,
            )
        raise ValueError("satellite response invariant violated")

    def _search_response(result) -> SatelliteSearchResponse:
        response = _response(result)
        if isinstance(response, SatelliteNotSearchedResponse):
            raise ValueError("satellite search cannot return not_searched")
        return response

    @router.post("/{field_id}/satellite/search-latest", response_model=SatelliteSearchResponse)
    async def search_latest(
        field_id: UUID,
        request: Request,
        session=Depends(get_db_session),
        settings=Depends(get_settings),
    ) -> SatelliteSearchResponse:
        user = await get_current_user(request, session)
        validate_csrf(request)
        provider = getattr(request.app.state, "cdse_stac_provider", None)
        service = SatelliteService(session, settings, provider=provider)
        field = await service.get_authorized_field(user_id=user.id, field_id=field_id)
        async with _provider_work(request, session, user.id, field.id, settings):
            result = await service.search_latest(
                user_id=user.id,
                field_id=field_id,
                authorized_field=field,
            )
        return _search_response(result)

    @router.get("/{field_id}/satellite/latest", response_model=SatelliteLatestResponse)
    async def get_latest(
        field_id: UUID,
        request: Request,
        session=Depends(get_db_session),
        settings=Depends(get_settings),
    ) -> SatelliteLatestResponse:
        user = await get_current_user(request, session)
        result = await SatelliteService(session, settings).get_latest(
            user_id=user.id, field_id=field_id
        )
        return _response(result)

    @router.get(
        "/{field_id}/satellite/preview",
        response_class=Response,
        responses={200: {"content": {"image/png": {}}}},
    )
    async def get_preview(
        field_id: UUID,
        request: Request,
        session=Depends(get_db_session),
        settings=Depends(get_settings),
    ) -> Response:
        user = await get_current_user(request, session)
        process_provider = getattr(request.app.state, "cdse_process_provider", None)
        service = SatelliteService(session, settings, process_provider=process_provider)
        field = await service.get_authorized_field(user_id=user.id, field_id=field_id)
        async with _provider_work(request, session, user.id, field.id, settings):
            preview = await service.get_preview(
                user_id=user.id,
                field_id=field_id,
                authorized_field=field,
            )
        return Response(
            content=preview.image_png,
            media_type="image/png",
            headers={
                "Cache-Control": "private, no-store",
                "Content-Disposition": 'inline; filename="satellite-preview.png"',
                "X-Content-Type-Options": "nosniff",
            },
        )

    @router.get(
        "/{field_id}/satellite/ndvi-summary",
        response_model=SatelliteNdviSummaryResponse,
    )
    async def get_ndvi_summary(
        field_id: UUID,
        request: Request,
        response: Response,
        session=Depends(get_db_session),
        settings=Depends(get_settings),
    ) -> SatelliteNdviSummaryResponse:
        user = await get_current_user(request, session)
        process_provider = getattr(request.app.state, "cdse_process_provider", None)
        service = SatelliteService(session, settings, process_provider=process_provider)
        field = await service.get_authorized_field(user_id=user.id, field_id=field_id)
        async with _provider_work(request, session, user.id, field.id, settings):
            summary = await service.get_ndvi_summary(
                user_id=user.id,
                field_id=field_id,
                authorized_field=field,
            )
        response.headers["Cache-Control"] = "private, no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return SatelliteNdviSummaryResponse(
            field_id=str(summary.field_id),
            acquired_at=summary.acquired_at,
            algorithm_version="agriscope-ndvi-summary-v1",
            ndvi_mean=summary.ndvi_mean,
            ndvi_min=summary.ndvi_min,
            ndvi_max=summary.ndvi_max,
            ndvi_stddev=summary.ndvi_stddev,
            sample_count=summary.sample_count,
            valid_sample_count=summary.valid_sample_count,
            valid_pixel_ratio=summary.valid_pixel_ratio,
            comparison=(
                SatelliteNdviComparisonResponse(**summary.comparison.__dict__)
                if summary.comparison is not None
                else None
            ),
            comparison_status=summary.comparison_status,
            comparison_reason=summary.comparison_reason,
            guidance=_guidance_response(ndvi_level_guidance(summary.ndvi_mean)),
        )
