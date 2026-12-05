"""Processing configuration, colour preset, and pixel sampling endpoints."""

from __future__ import annotations

import asyncio
from typing import Optional

from fastapi import APIRouter, HTTPException, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from app.cv.color_detector import PRESET_HSV_RANGES
from app.services.processing_service import processing_service

router = APIRouter(prefix="/processing", tags=["processing"])


class HSVRangePayload(BaseModel):
    h_min: int = Field(ge=0, le=179)
    h_max: int = Field(ge=0, le=179)
    s_min: int = Field(ge=0, le=255)
    s_max: int = Field(ge=0, le=255)
    v_min: int = Field(ge=0, le=255)
    v_max: int = Field(ge=0, le=255)


class ProcessingConfigUpdate(BaseModel):
    preset: Optional[str] = None
    ranges: Optional[list[HSVRangePayload]] = None
    sensitivity: Optional[int] = Field(default=None, ge=0, le=100)
    noise_removal: Optional[int] = Field(default=None, ge=0, le=5)
    kernel_size: Optional[int] = Field(default=None, ge=3, le=21)
    edge_feather: Optional[int] = Field(default=None, ge=0, le=15)
    min_component_area: Optional[int] = Field(default=None, ge=0, le=50000)
    min_area_ratio_percent: Optional[float] = Field(default=None, ge=0.0, le=5.0)
    spatial_filtering_enabled: Optional[bool] = None
    preview_mode: Optional[str] = None


class SampleColorRequest(BaseModel):
    x: float = Field(ge=0.0, le=1.0)
    y: float = Field(ge=0.0, le=1.0)


class CustomRgbRequest(BaseModel):
    r: int = Field(ge=0, le=255)
    g: int = Field(ge=0, le=255)
    b: int = Field(ge=0, le=255)


@router.get("/presets")
def list_presets() -> dict:
    """Return available cloak colour presets and their initial HSV ranges."""
    return {
        "presets": {
            name: [r.to_dict() for r in ranges]
            for name, ranges in PRESET_HSV_RANGES.items()
        }
    }


@router.get("/config")
def get_processing_config() -> dict:
    """Return active detection, refinement, preview mode, and processing metrics."""
    return processing_service.get_state()


@router.post("/config")
def update_processing_config(payload: ProcessingConfigUpdate) -> dict:
    """Update detection, mask refinement, or preview mode without stopping camera."""
    try:
        return processing_service.update_config(
            preset=payload.preset,
            ranges=[r.model_dump() for r in payload.ranges] if payload.ranges is not None else None,
            sensitivity=payload.sensitivity,
            noise_removal=payload.noise_removal,
            kernel_size=payload.kernel_size,
            edge_feather=payload.edge_feather,
            min_component_area=payload.min_component_area,
            min_area_ratio_percent=payload.min_area_ratio_percent,
            spatial_filtering_enabled=payload.spatial_filtering_enabled,
            preview_mode=payload.preview_mode,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/custom-color")
def set_custom_color(payload: CustomRgbRequest) -> dict:
    """Initialize custom HSV detection range from an explicit RGB colour."""
    return processing_service.set_custom_bgr(b=payload.b, g=payload.g, r=payload.r)


@router.post("/sample")
def sample_color(payload: SampleColorRequest) -> dict:
    """Sample a pixel from the active webcam frame and update custom HSV range."""
    try:
        return processing_service.sample_color_at(x_norm=payload.x, y_norm=payload.y)
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/background/capture")
async def capture_background() -> dict:
    """Capture multiple frames, validate scene stability, and store clean background."""
    try:
        return await asyncio.to_thread(processing_service.capture_background)
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/background/preview")
def get_background_preview() -> Response:
    """Return the calibrated background reference as a JPEG image."""
    jpeg_bytes = processing_service.get_background_preview_jpeg()
    if jpeg_bytes is None:
        raise HTTPException(status_code=404, detail="No background reference calibrated.")
    return Response(content=jpeg_bytes, media_type="image/jpeg")


@router.post("/background/clear")
def clear_background() -> dict:
    """Clear the stored background reference and disable the effect."""
    return processing_service.clear_background()


@router.post("/effect/start")
def start_effect() -> dict:
    """Enable live invisibility compositing using the calibrated background."""
    try:
        return processing_service.start_effect()
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/effect/stop")
def stop_effect() -> dict:
    """Stop live invisibility compositing while preserving camera preview."""
    return processing_service.stop_effect()


class LiveRecordExportRequest(BaseModel):
    output_path: str = Field(min_length=1)


@router.post("/record/start")
def start_live_recording() -> dict:
    """Start recording the processed invisibility output."""
    try:
        return processing_service.start_live_recording()
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/record/stop")
async def stop_live_recording() -> dict:
    """Stop live recording and finalize the processed MP4 without stopping camera/effect."""
    return await asyncio.to_thread(processing_service.stop_live_recording)


@router.get("/record/preview")
def preview_live_recording() -> FileResponse:
    """Stream the completed processed live recording MP4."""
    try:
        path = processing_service.get_live_recording_path()
        return FileResponse(path, media_type="video/mp4", filename=path.name)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/record/export")
async def export_live_recording(payload: LiveRecordExportRequest) -> dict:
    """Export the completed processed live recording MP4 to the chosen path."""
    try:
        return await asyncio.to_thread(
            processing_service.export_live_recording, payload.output_path
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except OSError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.delete("/record")
def discard_live_recording() -> dict:
    """Discard and delete the temporary processed live recording."""
    return processing_service.discard_live_recording()
