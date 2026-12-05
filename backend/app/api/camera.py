"""Camera control and live preview WebSocket endpoints."""

from __future__ import annotations

import asyncio
import json
import logging
import time
from dataclasses import asdict
from typing import Optional

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field

from app.services.camera_service import (
    DEFAULT_FPS,
    DEFAULT_HEIGHT,
    DEFAULT_WIDTH,
    camera_service,
)
from app.services.processing_service import processing_service

logger = logging.getLogger("invisibility_studio.api.camera")

router = APIRouter(prefix="/camera", tags=["camera"])

_active_preview_ws: Optional[WebSocket] = None
_preview_ws_lock = asyncio.Lock()


class CameraStartRequest(BaseModel):
    device_index: int = Field(default=0, ge=0, le=16)
    width: int = Field(default=DEFAULT_WIDTH, ge=160, le=3840)
    height: int = Field(default=DEFAULT_HEIGHT, ge=120, le=2160)
    fps: int = Field(default=DEFAULT_FPS, ge=1, le=120)


@router.get("/devices")
def list_camera_devices() -> dict:
    """Probe and return available local webcam devices."""
    devices = [asdict(device) for device in camera_service.list_devices()]
    return {
        "devices": devices,
        "available": len(devices) > 0,
        "status": camera_service.get_status().to_dict(),
    }


@router.get("/status")
def get_camera_status() -> dict:
    """Return the current camera status."""
    return camera_service.get_status().to_dict()


@router.post("/start")
def start_camera(payload: CameraStartRequest | None = None) -> dict:
    """Start capturing from the selected webcam with requested settings."""
    req = payload or CameraStartRequest()
    status = camera_service.start(
        device_index=req.device_index,
        width=req.width,
        height=req.height,
        fps=req.fps,
    )
    return status.to_dict()


@router.post("/configure")
def configure_camera(payload: CameraStartRequest) -> dict:
    """Apply camera device, resolution, and FPS settings (restarts only if changed)."""
    status = camera_service.start(
        device_index=payload.device_index,
        width=payload.width,
        height=payload.height,
        fps=payload.fps,
    )
    return status.to_dict()


@router.post("/stop")
def stop_camera() -> dict:
    """Stop the active webcam capture."""
    status = camera_service.stop()
    return status.to_dict()


@router.websocket("/ws/preview")
async def camera_preview_ws(websocket: WebSocket) -> None:
    """Stream latest JPEG frames from the active webcam over WebSocket."""
    global _active_preview_ws

    await websocket.accept()
    async with _preview_ws_lock:
        previous = _active_preview_ws
        _active_preview_ws = websocket
        if previous is not None and previous is not websocket:
            try:
                await previous.close(code=1000, reason="Superseded by new preview connection")
            except Exception:
                pass

    logger.info("Preview WebSocket client connected")

    last_frame_id = 0
    sent_in_window = 0
    window_start = time.monotonic()
    last_status_sent = 0.0
    measured_preview_fps = 0.0

    try:
        while True:
            status = camera_service.get_status()
            now = time.monotonic()

            if not status.running:
                processing_service.reset_metrics()
                measured_preview_fps = 0.0
                sent_in_window = 0
                window_start = now
                if now - last_status_sent >= 0.25:
                    proc_state = processing_service.get_state()
                    await websocket.send_text(
                        json.dumps(
                            {
                                "type": "status",
                                "camera": status.to_dict(),
                                "processing": proc_state["status"],
                                "interference": proc_state["interference"],
                                "lighting": proc_state["lighting"],
                                "calibration": proc_state["calibration"],
                                "effect_active": proc_state["effect_active"],
                                "preview_mode": proc_state["preview_mode"],
                                "recording": proc_state["recording"],
                                "preview_fps": 0.0,
                            }
                        )
                    )
                    last_status_sent = now
                await asyncio.sleep(0.1)
                continue

            frame_result = await asyncio.to_thread(
                processing_service.get_latest_output_jpeg, last_frame_id
            )

            if frame_result is not None:
                frame_id, frame_bytes = frame_result
                last_frame_id = frame_id
                await websocket.send_bytes(frame_bytes)
                sent_in_window += 1

            now = time.monotonic()
            window_elapsed = now - window_start
            if window_elapsed >= 1.0:
                measured_preview_fps = round(sent_in_window / window_elapsed, 1)
                sent_in_window = 0
                window_start = now

            if now - last_status_sent >= 0.5:
                updated_status = camera_service.get_status()
                proc_state = processing_service.get_state()
                await websocket.send_text(
                    json.dumps(
                        {
                            "type": "status",
                            "camera": updated_status.to_dict(),
                            "processing": proc_state["status"],
                            "interference": proc_state["interference"],
                            "lighting": proc_state["lighting"],
                            "calibration": proc_state["calibration"],
                            "effect_active": proc_state["effect_active"],
                            "preview_mode": proc_state["preview_mode"],
                            "recording": proc_state["recording"],
                            "preview_fps": measured_preview_fps,
                        }
                    )
                )
                last_status_sent = now

            # Pace slightly based on requested FPS without building a backlog.
            target_interval = 1.0 / max(15, min(60, status.requested_fps))
            await asyncio.sleep(min(0.015, target_interval * 0.4))
    except WebSocketDisconnect:
        logger.info("Preview WebSocket client disconnected")
    except Exception as exc:
        logger.warning("Preview WebSocket closed with error: %s", exc)
    finally:
        async with _preview_ws_lock:
            if _active_preview_ws is websocket:
                _active_preview_ws = None
