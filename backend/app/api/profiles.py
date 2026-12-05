"""Assisted cloak detection and colour profile persistence endpoints."""

from __future__ import annotations

from typing import Literal, Optional

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, Field

from app.api.processing import HSVRangePayload
from app.services.profile_service import profile_service

router = APIRouter(prefix="/profiles", tags=["profiles"])


class FreezeFrameRequest(BaseModel):
    studio: Literal["live", "photo", "video"]
    frame_index: Optional[int] = Field(default=None, ge=0)


class SampleRegionPayload(BaseModel):
    x: int = Field(ge=0)
    y: int = Field(ge=0)
    width: int = Field(ge=2)
    height: int = Field(ge=2)


class EstimateProfileRequest(BaseModel):
    studio: Literal["live", "photo", "video"]
    regions: list[SampleRegionPayload] = Field(min_length=1)


class PreviewMaskRequest(BaseModel):
    studio: Literal["live", "photo", "video"]
    ranges: list[HSVRangePayload] = Field(min_length=1)
    sensitivity: int = Field(default=50, ge=0, le=100)
    noise_removal: int = Field(default=2, ge=0, le=5)
    kernel_size: int = Field(default=5, ge=3, le=21)
    edge_feather: int = Field(default=0, ge=0, le=15)
    min_component_area: int = Field(default=150, ge=0, le=50000)
    min_area_ratio_percent: float = Field(default=0.0, ge=0.0, le=5.0)
    spatial_filtering_enabled: bool = True
    mode: Literal["mask", "overlay"] = "overlay"


class ApplyProfileRequest(BaseModel):
    studio: Literal["live", "photo", "video"]
    ranges: list[HSVRangePayload] = Field(min_length=1)
    sensitivity: int = Field(default=50, ge=0, le=100)
    noise_removal: Optional[int] = Field(default=None, ge=0, le=5)
    kernel_size: Optional[int] = Field(default=None, ge=3, le=21)
    edge_feather: Optional[int] = Field(default=None, ge=0, le=15)
    min_component_area: Optional[int] = Field(default=None, ge=0, le=50000)
    min_area_ratio_percent: Optional[float] = Field(default=None, ge=0.0, le=5.0)
    spatial_filtering_enabled: Optional[bool] = None
    lighting_baseline: Optional[dict] = None


class SaveProfileRequest(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    ranges: list[HSVRangePayload] = Field(min_length=1)
    sensitivity: int = Field(default=50, ge=0, le=100)
    noise_removal: int = Field(default=2, ge=0, le=5)
    kernel_size: int = Field(default=5, ge=3, le=21)
    edge_feather: int = Field(default=0, ge=0, le=15)
    min_component_area: int = Field(default=150, ge=0, le=50000)
    min_area_ratio_percent: float = Field(default=0.0, ge=0.0, le=5.0)
    spatial_filtering_enabled: bool = True
    lighting_baseline: Optional[dict] = None
    overwrite: bool = False


class UpdateProfileRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=80)
    ranges: Optional[list[HSVRangePayload]] = None
    sensitivity: Optional[int] = Field(default=None, ge=0, le=100)
    noise_removal: Optional[int] = Field(default=None, ge=0, le=5)
    kernel_size: Optional[int] = Field(default=None, ge=3, le=21)
    edge_feather: Optional[int] = Field(default=None, ge=0, le=15)


@router.post("/freeze")
def freeze_studio_frame(payload: FreezeFrameRequest) -> dict:
    """Freeze a representative frame from the requested studio for sampling."""
    try:
        return profile_service.freeze_studio_frame(
            studio=payload.studio, frame_index=payload.frame_index
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/frozen/{studio}")
def get_frozen_frame(studio: Literal["live", "photo", "video"]) -> Response:
    """Return JPEG bytes of the frozen frame for rectangle selection."""
    try:
        return Response(
            content=profile_service.get_frozen_frame_jpeg(studio),
            media_type="image/jpeg",
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.delete("/frozen/{studio}")
def clear_frozen_frame(studio: Literal["live", "photo", "video"]) -> dict:
    """Release the frozen frame from memory."""
    profile_service.clear_frozen_frame(studio)
    return {"cleared": True}


@router.post("/estimate")
def estimate_profile(payload: EstimateProfileRequest) -> dict:
    """Generate an unsaved HSV colour profile from sampled regions."""
    try:
        return profile_service.estimate_from_frozen(
            studio=payload.studio,
            regions=[r.model_dump() for r in payload.regions],
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/preview-mask")
def preview_mask(payload: PreviewMaskRequest) -> Response:
    """Render mask/overlay preview on the frozen frame for live editor feedback."""
    try:
        jpeg = profile_service.preview_mask_on_frozen(
            studio=payload.studio,
            ranges=[r.model_dump() for r in payload.ranges],
            sensitivity=payload.sensitivity,
            noise_removal=payload.noise_removal,
            kernel_size=payload.kernel_size,
            edge_feather=payload.edge_feather,
            min_component_area=payload.min_component_area,
            min_area_ratio_percent=payload.min_area_ratio_percent,
            spatial_filtering_enabled=payload.spatial_filtering_enabled,
            mode=payload.mode,
        )
        return Response(content=jpeg, media_type="image/jpeg")
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/apply")
def apply_profile(payload: ApplyProfileRequest) -> dict:
    """Apply an HSV profile to the target studio without saving it."""
    try:
        return profile_service.apply_to_studio(
            studio=payload.studio,
            ranges=[r.model_dump() for r in payload.ranges],
            sensitivity=payload.sensitivity,
            noise_removal=payload.noise_removal,
            kernel_size=payload.kernel_size,
            edge_feather=payload.edge_feather,
            min_component_area=payload.min_component_area,
            min_area_ratio_percent=payload.min_area_ratio_percent,
            spatial_filtering_enabled=payload.spatial_filtering_enabled,
            lighting_baseline=payload.lighting_baseline,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("")
def list_profiles() -> dict:
    """List all locally saved colour profiles."""
    return {"profiles": profile_service.list_profiles()}


@router.get("/{profile_id}")
def get_profile(profile_id: str) -> dict:
    """Retrieve a single saved colour profile."""
    try:
        return profile_service.get_profile(profile_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("")
def save_profile(payload: SaveProfileRequest) -> dict:
    """Explicitly save a colour profile locally."""
    try:
        return profile_service.save_profile(
            name=payload.name,
            ranges=[r.model_dump() for r in payload.ranges],
            sensitivity=payload.sensitivity,
            noise_removal=payload.noise_removal,
            kernel_size=payload.kernel_size,
            edge_feather=payload.edge_feather,
            min_component_area=payload.min_component_area,
            min_area_ratio_percent=payload.min_area_ratio_percent,
            spatial_filtering_enabled=payload.spatial_filtering_enabled,
            lighting_baseline=payload.lighting_baseline,
            overwrite=payload.overwrite,
        )
    except FileExistsError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.patch("/{profile_id}")
def update_profile(profile_id: str, payload: UpdateProfileRequest) -> dict:
    """Rename or update a saved colour profile."""
    try:
        return profile_service.update_profile(
            profile_id,
            name=payload.name,
            ranges=(
                [r.model_dump() for r in payload.ranges]
                if payload.ranges is not None
                else None
            ),
            sensitivity=payload.sensitivity,
            noise_removal=payload.noise_removal,
            kernel_size=payload.kernel_size,
            edge_feather=payload.edge_feather,
            min_component_area=payload.min_component_area,
            min_area_ratio_percent=payload.min_area_ratio_percent,
            spatial_filtering_enabled=payload.spatial_filtering_enabled,
            lighting_baseline=payload.lighting_baseline,
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except FileExistsError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.delete("/{profile_id}")
def delete_profile(profile_id: str) -> dict:
    """Delete a saved colour profile."""
    try:
        return profile_service.delete_profile(profile_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
