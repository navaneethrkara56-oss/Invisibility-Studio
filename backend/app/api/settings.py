"""Application settings API endpoints."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.services.processing_service import processing_service
from app.services.settings_service import settings_service
from app.services.video_service import video_service

router = APIRouter(prefix="/settings", tags=["settings"])


class SettingsPatchPayload(BaseModel):
    general: Optional[dict] = None
    detection: Optional[dict] = None
    camera: Optional[dict] = None
    processing: Optional[dict] = None
    appearance: Optional[dict] = None


def _sync_lighting_monitor_preferences(settings: dict) -> None:
    proc_prefs = settings.get("processing", {})
    enabled = bool(proc_prefs.get("lighting_monitoring_enabled", True))
    luma_thresh = float(proc_prefs.get("lighting_luma_threshold", 24.0))
    confirm_frames = int(proc_prefs.get("lighting_confirm_frames", 5))

    for monitor in (processing_service._lighting_monitor, video_service._lighting_monitor):
        monitor.luma_delta_threshold = luma_thresh
        monitor.confirm_frames = confirm_frames
        if not enabled:
            monitor.set_baseline(None)


@router.get("")
def get_settings() -> dict:
    """Return persistent application settings."""
    return settings_service.get_settings()


@router.patch("")
def update_settings(payload: SettingsPatchPayload) -> dict:
    """Validate, persist, and apply global preferences without overwriting active studio HSV."""
    try:
        updated = settings_service.update_settings(
            payload.model_dump(exclude_none=True)
        )
        _sync_lighting_monitor_preferences(updated)
        return updated
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/reset")
def reset_settings() -> dict:
    """Restore default application settings without deleting saved colour profiles."""
    reset = settings_service.reset_defaults()
    _sync_lighting_monitor_preferences(reset)
    return reset
