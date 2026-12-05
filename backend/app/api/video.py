"""Video Studio API endpoints for video import, background, frame preview, and export."""

from __future__ import annotations

import asyncio
from typing import Optional

from fastapi import APIRouter, HTTPException, Query, Response
from pydantic import BaseModel, Field

from app.api.processing import CustomRgbRequest, ProcessingConfigUpdate
from app.services.capture_service import capture_service
from app.services.video_service import video_service

router = APIRouter(prefix="/video", tags=["video"])


class VideoImportRequest(BaseModel):
    file_path: str = Field(min_length=1)


class VideoUseCaptureRequest(BaseModel):
    snapshot_id: str = Field(min_length=1)


class VideoExportRequest(BaseModel):
    output_path: str = Field(min_length=1)


@router.get("/state")
def get_video_state() -> dict:
    """Return current Video Studio state and export progress."""
    return video_service.get_state()


@router.post("/import/video")
async def import_video(payload: VideoImportRequest) -> dict:
    """Load and validate an uploaded foreground video."""
    try:
        return await asyncio.to_thread(
            video_service.load_video, payload.file_path, "upload", False
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/use-recording")
async def use_recorded_video() -> dict:
    """Adopt the webcam-recorded temporary clip as the Video Studio foreground."""
    try:
        recorded_path = capture_service.get_recorded_file_path()
        state = await asyncio.to_thread(
            video_service.load_video, str(recorded_path), "webcam", True
        )
        capture_service.discard_recording()
        return state
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/import/background")
async def import_video_background(payload: VideoImportRequest) -> dict:
    """Load and validate an uploaded clean background image."""
    try:
        return await asyncio.to_thread(
            video_service.load_background_file, payload.file_path
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/use-capture/background")
def use_captured_background(payload: VideoUseCaptureRequest) -> dict:
    """Use a captured webcam snapshot as the Video Studio background reference."""
    try:
        frame = capture_service.get_snapshot_bgr(payload.snapshot_id)
        state = video_service.load_background_array(
            frame, label="Webcam Background Capture"
        )
        capture_service.discard_snapshot(payload.snapshot_id)
        return state
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/preview/background")
def get_video_background_preview() -> Response:
    """Return JPEG preview of the Video Studio clean background reference."""
    try:
        return Response(
            content=video_service.get_background_preview_jpeg(),
            media_type="image/jpeg",
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/config")
def update_video_config(payload: ProcessingConfigUpdate) -> dict:
    """Update Video Studio detection, mask refinement, or preview mode."""
    try:
        return video_service.update_config(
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
def set_video_custom_color(payload: CustomRgbRequest) -> dict:
    """Initialize custom HSV detection range from an explicit RGB colour."""
    return video_service.set_custom_bgr(b=payload.b, g=payload.g, r=payload.r)


@router.get("/preview/frame")
async def get_video_frame_preview(
    index: int = Query(default=0, ge=0),
    mode: Optional[str] = Query(default=None),
) -> Response:
    """Decode and process a single video frame for preview/playback."""
    try:
        jpeg_bytes = await asyncio.to_thread(
            video_service.get_frame_preview_jpeg, index, mode
        )
        return Response(content=jpeg_bytes, media_type="image/jpeg")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/export")
def start_video_export(payload: VideoExportRequest) -> dict:
    """Start incremental frame-by-frame MP4 export."""
    try:
        return video_service.start_export(payload.output_path)
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/export/cancel")
def cancel_video_export() -> dict:
    """Cancel an active video export and remove partial output."""
    return video_service.cancel_export()
