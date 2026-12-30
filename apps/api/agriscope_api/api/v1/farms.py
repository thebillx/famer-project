"""Farm and field API routes."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any, Literal
from uuid import UUID

from apps.api.agriscope_api.api.v1.satellite import NdviGuidanceResponse, _guidance_response
from apps.api.agriscope_api.core.security import NO_NUL
from packages.geospatial.agriscope_geospatial.ndvi_guidance import (
    ndvi_level_guidance,
    overview_change_guidance,
)

try:
    from fastapi import APIRouter, Depends, Request, Response, status
    from pydantic import BaseModel, Field
except Exception:  # pragma: no cover
    APIRouter = None  # type: ignore[assignment]
    Depends = None  # type: ignore[assignment]
    Request = object  # type: ignore[assignment]
    Response = object  # type: ignore[assignment]
    status = None  # type: ignore[assignment]

    class BaseModel:  # type: ignore[no-redef]
        pass

    def Field(*args, **kwargs):  # type: ignore[no-untyped-def]
        return None


class FarmCreateRequest(BaseModel):
    organization_id: UUID
    name: str = Field(min_length=1, max_length=200, pattern=NO_NUL)
    province: str | None = Field(default=None, max_length=120, pattern=NO_NUL)


class FarmUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200, pattern=NO_NUL)
    province: str | None = Field(default=None, max_length=120, pattern=NO_NUL)


class FarmResponse(BaseModel):
    id: str
    organization_id: str
    name: str
    province: str | None
    status: str
    created_at: datetime
    updated_at: datetime


class FieldCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=200, pattern=NO_NUL)
    geometry: dict[str, Any]


class FieldUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200, pattern=NO_NUL)
    geometry: dict[str, Any] | None = None


class FieldResponse(BaseModel):
    id: str
    farm_id: str
    organization_id: str
    name: str
    geometry: dict[str, Any]
    area_sqm: Decimal
    area_rai: Decimal
    status: str
    created_at: datetime
    updated_at: datetime


class FarmInspectionOverviewItemResponse(BaseModel):
    field_id: str
    status: Literal[
        "NEEDS_INSPECTION",
        "AWAITING_CONFIRMATION",
        "MEASURED",
        "NOT_ASSESSABLE",
        "FIRST_OBSERVATION",
        "NO_ANALYSIS",
    ]
    needs_inspection: bool
    latest_observation_id: str | None
    latest_acquired_at: datetime | None
    latest_ndvi_mean: float | None
    previous_observation_id: str | None
    previous_acquired_at: datetime | None
    previous_ndvi_mean: float | None
    ndvi_delta: float | None
    direction: Literal["increased", "decreased", "unchanged"] | None
    changed_area_rai: float | None
    common_support_ratio: float | None
    level_guidance: NdviGuidanceResponse | None
    change_guidance: NdviGuidanceResponse | None
    visited_at: datetime | None


class FieldVisitResponse(BaseModel):
    field_id: str
    observation_id: str
    visited_at: datetime


router = APIRouter(tags=["farms"]) if APIRouter else None


if router:
    from apps.api.agriscope_api.core.csrf import validate_csrf
    from apps.api.agriscope_api.core.rate_limit import (
        RateLimitBucket,
        client_ip_bucket,
        enforce_rate_limit,
    )
    from apps.api.agriscope_api.core.security import Role
    from apps.api.agriscope_api.dependencies.auth import (
        get_active_membership,
        get_current_user,
        require_minimum_role,
    )
    from apps.api.agriscope_api.dependencies.runtime import get_db_session, get_settings
    from apps.api.agriscope_api.services.farms import FarmService
    from apps.api.agriscope_api.services.satellite import SatelliteService

    def _farm_response(farm) -> FarmResponse:
        return FarmResponse(
            id=str(farm.id),
            organization_id=str(farm.organization_id),
            name=farm.name,
            province=farm.province,
            status=farm.status,
            created_at=farm.created_at,
            updated_at=farm.updated_at,
        )

    def _field_response(field) -> FieldResponse:
        return FieldResponse(
            id=str(field.id),
            farm_id=str(field.farm_id),
            organization_id=str(field.organization_id),
            name=field.name,
            geometry=field.geometry,
            area_sqm=field.area_sqm,
            area_rai=field.area_rai,
            status=field.status,
            created_at=field.created_at,
            updated_at=field.updated_at,
        )

    def _enforce_mutation_limit(request: Request, user) -> None:
        settings = request.app.state.settings
        enforce_rate_limit(
            request,
            [
                client_ip_bucket(request, "mutation-ip", settings.rate_limit_mutation_ip),
                RateLimitBucket(
                    "mutation-subject",
                    str(user.id),
                    settings.rate_limit_mutation_subject,
                ),
            ],
        )

    @router.post("/farms", status_code=status.HTTP_201_CREATED, response_model=FarmResponse)
    async def create_farm(
        payload: FarmCreateRequest,
        request: Request,
        session=Depends(get_db_session),
    ) -> FarmResponse:
        user = await get_current_user(request, session)
        validate_csrf(request)
        organization_id = payload.organization_id
        membership = await get_active_membership(session, user, organization_id)
        require_minimum_role(membership, Role.FIELD_MANAGER)
        _enforce_mutation_limit(request, user)
        farm = await FarmService(session).create_farm(
            user_id=user.id,
            organization_id=organization_id,
            name=payload.name,
            province=payload.province,
        )
        return _farm_response(farm)

    @router.get("/farms", response_model=list[FarmResponse])
    async def list_farms(
        request: Request,
        organization_id: UUID | None = None,
        session=Depends(get_db_session),
    ) -> list[FarmResponse]:
        user = await get_current_user(request, session)
        if organization_id is not None:
            await get_active_membership(session, user, organization_id)
        farms = await FarmService(session).list_farms(user_id=user.id, organization_id=organization_id)
        return [_farm_response(farm) for farm in farms]

    @router.get("/farms/{farm_id}", response_model=FarmResponse)
    async def get_farm(
        farm_id: UUID,
        request: Request,
        session=Depends(get_db_session),
    ) -> FarmResponse:
        user = await get_current_user(request, session)
        farm = await FarmService(session).get_farm(user_id=user.id, farm_id=farm_id)
        return _farm_response(farm)

    @router.get(
        "/farms/{farm_id}/inspection-overview",
        response_model=list[FarmInspectionOverviewItemResponse],
    )
    async def get_farm_inspection_overview(
        farm_id: UUID,
        request: Request,
        session=Depends(get_db_session),
        settings=Depends(get_settings),
    ) -> list[FarmInspectionOverviewItemResponse]:
        user = await get_current_user(request, session)
        rows = await SatelliteService(session, settings).get_farm_inspection_overview(
            user_id=user.id,
            farm_id=farm_id,
        )
        return [
            FarmInspectionOverviewItemResponse(
                field_id=str(row.field_id),
                status=row.status,
                needs_inspection=row.needs_inspection,
                latest_observation_id=(
                    str(row.latest_observation_id)
                    if row.latest_observation_id is not None
                    else None
                ),
                latest_acquired_at=row.latest_acquired_at,
                latest_ndvi_mean=row.latest_ndvi_mean,
                previous_observation_id=(
                    str(row.previous_observation_id)
                    if row.previous_observation_id is not None
                    else None
                ),
                previous_acquired_at=row.previous_acquired_at,
                previous_ndvi_mean=row.previous_ndvi_mean,
                ndvi_delta=row.ndvi_delta,
                direction=row.direction,
                changed_area_rai=row.changed_area_rai,
                common_support_ratio=row.common_support_ratio,
                # Synthetic demo values are not real measurements, so they get no farmer guidance.
                level_guidance=(
                    _guidance_response(ndvi_level_guidance(row.latest_ndvi_mean))
                    if row.latest_ndvi_mean is not None and not row.synthetic_demo
                    else None
                ),
                change_guidance=(
                    _guidance_response(guidance)
                    if not row.synthetic_demo
                    and (guidance := overview_change_guidance(status=row.status, ndvi_delta=row.ndvi_delta)) is not None
                    else None
                ),
                visited_at=row.visited_at,
            )
            for row in rows
        ]

    @router.patch("/farms/{farm_id}", response_model=FarmResponse)
    async def update_farm(
        farm_id: UUID,
        payload: FarmUpdateRequest,
        request: Request,
        session=Depends(get_db_session),
    ) -> FarmResponse:
        user = await get_current_user(request, session)
        validate_csrf(request)
        existing = await FarmService(session).get_farm(user_id=user.id, farm_id=farm_id)
        membership = await get_active_membership(session, user, existing.organization_id)
        require_minimum_role(membership, Role.FIELD_MANAGER)
        _enforce_mutation_limit(request, user)
        farm = await FarmService(session).update_farm(
            user_id=user.id,
            farm_id=farm_id,
            name=payload.name,
            province=payload.province,
            update_province="province" in payload.model_fields_set,
        )
        return _farm_response(farm)

    @router.delete("/farms/{farm_id}", status_code=status.HTTP_204_NO_CONTENT)
    async def delete_farm(
        farm_id: UUID,
        request: Request,
        response: Response,
        session=Depends(get_db_session),
    ) -> Response:
        user = await get_current_user(request, session)
        validate_csrf(request)
        existing = await FarmService(session).get_farm(user_id=user.id, farm_id=farm_id)
        membership = await get_active_membership(session, user, existing.organization_id)
        require_minimum_role(membership, Role.FIELD_MANAGER)
        _enforce_mutation_limit(request, user)
        await FarmService(session).delete_farm(user_id=user.id, farm_id=farm_id)
        response.status_code = status.HTTP_204_NO_CONTENT
        return response

    @router.post(
        "/farms/{farm_id}/fields",
        status_code=status.HTTP_201_CREATED,
        response_model=FieldResponse,
    )
    async def create_field(
        farm_id: UUID,
        payload: FieldCreateRequest,
        request: Request,
        session=Depends(get_db_session),
    ) -> FieldResponse:
        user = await get_current_user(request, session)
        validate_csrf(request)
        farm = await FarmService(session).get_farm(user_id=user.id, farm_id=farm_id)
        membership = await get_active_membership(session, user, farm.organization_id)
        require_minimum_role(membership, Role.FIELD_MANAGER)
        _enforce_mutation_limit(request, user)
        field = await FarmService(session).create_field(
            user_id=user.id,
            farm_id=farm_id,
            name=payload.name,
            geometry=payload.geometry,
        )
        return _field_response(field)

    @router.get("/farms/{farm_id}/fields", response_model=list[FieldResponse])
    async def list_fields(
        farm_id: UUID,
        request: Request,
        session=Depends(get_db_session),
    ) -> list[FieldResponse]:
        user = await get_current_user(request, session)
        fields = await FarmService(session).list_fields(user_id=user.id, farm_id=farm_id)
        return [_field_response(field) for field in fields]

    @router.get("/fields/{field_id}", response_model=FieldResponse)
    async def get_field(
        field_id: UUID,
        request: Request,
        session=Depends(get_db_session),
    ) -> FieldResponse:
        user = await get_current_user(request, session)
        field = await FarmService(session).get_field(user_id=user.id, field_id=field_id)
        return _field_response(field)

    @router.patch("/fields/{field_id}", response_model=FieldResponse)
    async def update_field(
        field_id: UUID,
        payload: FieldUpdateRequest,
        request: Request,
        session=Depends(get_db_session),
    ) -> FieldResponse:
        user = await get_current_user(request, session)
        validate_csrf(request)
        existing = await FarmService(session).get_field(user_id=user.id, field_id=field_id)
        membership = await get_active_membership(session, user, existing.organization_id)
        require_minimum_role(membership, Role.FIELD_MANAGER)
        _enforce_mutation_limit(request, user)
        field = await FarmService(session).update_field(
            user_id=user.id,
            field_id=field_id,
            name=payload.name,
            geometry=payload.geometry,
        )
        return _field_response(field)

    @router.delete("/fields/{field_id}", status_code=status.HTTP_204_NO_CONTENT)
    async def delete_field(
        field_id: UUID,
        request: Request,
        response: Response,
        session=Depends(get_db_session),
    ) -> Response:
        user = await get_current_user(request, session)
        validate_csrf(request)
        existing = await FarmService(session).get_field(user_id=user.id, field_id=field_id)
        membership = await get_active_membership(session, user, existing.organization_id)
        require_minimum_role(membership, Role.FIELD_MANAGER)
        _enforce_mutation_limit(request, user)
        await FarmService(session).delete_field(user_id=user.id, field_id=field_id)
        response.status_code = status.HTTP_204_NO_CONTENT
        return response

    async def _field_for_visit(field_id: UUID, request: Request, session):
        user = await get_current_user(request, session)
        validate_csrf(request)
        field = await FarmService(session).get_field(user_id=user.id, field_id=field_id)
        membership = await get_active_membership(session, user, field.organization_id)
        require_minimum_role(membership, Role.FIELD_MANAGER)
        _enforce_mutation_limit(request, user)
        return user, field

    @router.post(
        "/fields/{field_id}/observations/{observation_id}/visit",
        response_model=FieldVisitResponse,
    )
    async def mark_field_visited(
        field_id: UUID,
        observation_id: UUID,
        request: Request,
        session=Depends(get_db_session),
        settings=Depends(get_settings),
    ) -> FieldVisitResponse:
        user, field = await _field_for_visit(field_id, request, session)
        visited_at = await SatelliteService(session, settings).mark_field_visited(
            user_id=user.id, field=field, observation_id=observation_id
        )
        return FieldVisitResponse(
            field_id=str(field.id), observation_id=str(observation_id), visited_at=visited_at
        )

    @router.delete(
        "/fields/{field_id}/observations/{observation_id}/visit",
        status_code=status.HTTP_204_NO_CONTENT,
    )
    async def clear_field_visit(
        field_id: UUID,
        observation_id: UUID,
        request: Request,
        response: Response,
        session=Depends(get_db_session),
        settings=Depends(get_settings),
    ) -> Response:
        user, field = await _field_for_visit(field_id, request, session)
        await SatelliteService(session, settings).clear_field_visit(
            user_id=user.id, field=field, observation_id=observation_id
        )
        response.status_code = status.HTTP_204_NO_CONTENT
        return response
