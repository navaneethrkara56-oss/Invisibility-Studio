"""Shared webcam capture and recording endpoints for Photo & Video Studio."""

from __future__ import annotations

import asyncio

from fastapi import APIRouter, HTTPException, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from app.services.camera_service import DEFAULT_FPS, DEFAULT_HEIGHT, DEFAULT_WIDTH
from app.services.capture_service import capture_service

router = APIRouter(prefix="/capture", tags=["capture"])


class ClaimCameraRequest(BaseModel):
    owner: str = Field(pattern="^(live|photo|video)$")
    device_index: int = Field(default=0, ge=0, le=16)
    width: int = Field(default=DEFAULT_WIDTH, ge=160, le=3840)
    height: int = Field(default=DEFAULT_HEIGHT, ge=120, le=2160)
    fps: int = Field(default=DEFAULT_FPS, ge=1, le=120)
    force: bool = False


class ReleaseCameraRequest(BaseModel):
    owner: str = Field(pattern="^(live|photo|video)$")


@router.get("/status")
def get_capture_status() -> dict:
    """Return current camera ownership and recording status."""
    return capture_service.get_status()


@router.post("/claim")
def claim_camera(payload: ClaimCameraRequest) -> dict:
    """Claim camera ownership for a studio, surfacing conflicts unless force=True."""
    try:
        return capture_service.claim_camera(
            owner=payload.owner,
            device_index=payload.device_index,
            width=payload.width,
            height=payload.height,
            fps=payload.fps,
            force=payload.force,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/release")
def release_camera(payload: ReleaseCameraRequest) -> dict:
    """Release camera if owned by the specified studio."""
    return capture_service.release_camera(owner=payload.owner)


@router.post("/still")
def capture_still() -> dict:
    """Capture a single still frame from the active CameraService."""
    try:
        return capture_service.capture_still()
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.get("/still/{snapshot_id}/preview")
def get_still_preview(snapshot_id: str) -> Response:
    """Return JPEG preview bytes for a captured still snapshot."""
    try:
        jpeg_bytes = capture_service.get_snapshot_jpeg(snapshot_id)
        return Response(content=jpeg_bytes, media_type="image/jpeg")
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.delete("/still/{snapshot_id}")
def discard_still(snapshot_id: str) -> dict:
    """Discard a temporary captured snapshot."""
    capture_service.discard_snapshot(snapshot_id)
    return {"discarded": True}


@router.post("/record/start")
def start_recording() -> dict:
    """Start foreground-only webcam recording."""
    try:
        return capture_service.start_recording()
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/record/stop")
async def stop_recording() -> dict:
    """Stop webcam recording and finalize the temporary MP4 file."""
    return await asyncio.to_thread(capture_service.stop_recording)


@router.get("/record/preview")
def preview_recording() -> FileResponse:
    """Stream the temporary recorded MP4 clip for preview."""
    try:
        path = capture_service.get_recorded_file_path()
        return FileResponse(path, media_type="video/mp4", filename=path.name)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.delete("/record")
def discard_recording() -> dict:
    """Discard and delete the temporary webcam recording."""
    return capture_service.discard_recording()
