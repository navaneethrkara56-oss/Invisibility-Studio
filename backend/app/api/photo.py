"""Photo Studio API endpoints for still-image import, processing, preview, and export."""

from __future__ import annotations

import asyncio
from typing import Literal, Optional

from fastapi import APIRouter, HTTPException, Query, Response
from pydantic import BaseModel, Field

from app.api.processing import CustomRgbRequest, ProcessingConfigUpdate
from app.services.capture_service import capture_service
from app.services.photo_service import photo_service

router = APIRouter(prefix="/photo", tags=["photo"])


class PhotoImportRequest(BaseModel):
    file_path: str = Field(min_length=1)


class PhotoUseCaptureRequest(BaseModel):
    snapshot_id: str = Field(min_length=1)


class PhotoExportRequest(BaseModel):
    output_path: str = Field(min_length=1)
    format: Literal["png", "jpeg"] = "png"
    quality: int = Field(default=95, ge=1, le=100)


@router.get("/state")
def get_photo_state() -> dict:
    """Return current Photo Studio session state."""
    return photo_service.get_state()


@router.post("/import/foreground")
async def import_foreground(payload: PhotoImportRequest) -> dict:
    """Load and validate the foreground photograph."""
    try:
        return await asyncio.to_thread(photo_service.load_foreground, payload.file_path)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/import/background")
async def import_background(payload: PhotoImportRequest) -> dict:
    """Load and validate the clean background photograph."""
    try:
        return await asyncio.to_thread(photo_service.load_background, payload.file_path)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/use-capture/{target}")
def use_webcam_capture(
    target: Literal["foreground", "background"],
    payload: PhotoUseCaptureRequest,
) -> dict:
    """Use a captured webcam snapshot as the Photo Studio foreground or background."""
    try:
        frame = capture_service.get_snapshot_bgr(payload.snapshot_id)
        if target == "foreground":
            state = photo_service.load_foreground_array(
                frame, label="Webcam Foreground Capture"
            )
        else:
            state = photo_service.load_background_array(
                frame, label="Webcam Background Capture"
            )
        capture_service.discard_snapshot(payload.snapshot_id)
        return state
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/config")
def update_photo_config(payload: ProcessingConfigUpdate) -> dict:
    """Update Photo Studio detection, mask refinement, or preview mode."""
    try:
        return photo_service.update_config(
            preset=payload.preset,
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
            preview_mode=payload.preview_mode,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/custom-color")
def set_photo_custom_color(payload: CustomRgbRequest) -> dict:
    """Initialize custom HSV detection range from an explicit RGB colour."""
    return photo_service.set_custom_bgr(b=payload.b, g=payload.g, r=payload.r)


@router.post("/process")
async def process_photo() -> dict:
    """Run (or reuse cached) HSV detection, mask refinement, and compositing."""
    try:
        return await asyncio.to_thread(photo_service.process)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/preview/source/{target}")
def get_source_preview(target: Literal["foreground", "background"]) -> Response:
    """Return a JPEG preview of the imported foreground or background photo."""
    try:
        jpeg_bytes = photo_service.get_source_preview_jpeg(target)
        return Response(content=jpeg_bytes, media_type="image/jpeg")
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get("/preview/result")
async def get_result_preview(mode: Optional[str] = Query(default=None)) -> Response:
    """Return a JPEG preview of the selected Photo Studio result mode."""
    try:
        jpeg_bytes = await asyncio.to_thread(photo_service.get_result_preview_jpeg, mode)
        return Response(content=jpeg_bytes, media_type="image/jpeg")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/export")
async def export_photo(payload: PhotoExportRequest) -> dict:
    """Export only the final composited image at full original dimensions."""
    try:
        return await asyncio.to_thread(
            photo_service.export,
            payload.output_path,
            payload.format,
            payload.quality,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
