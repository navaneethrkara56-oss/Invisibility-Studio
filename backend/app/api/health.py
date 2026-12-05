"""Health and status endpoints."""

from __future__ import annotations

import platform
import time

import cv2
import numpy as np
from fastapi import APIRouter

from app.config import settings
from app.services.camera_service import camera_service

router = APIRouter(tags=["health"])

_START_TIME = time.monotonic()


@router.get("/health")
def get_health() -> dict:
    """Return backend liveness and environment metadata."""
    return {
        "status": "ok",
        "service": settings.app_name,
        "version": settings.version,
        "uptime_seconds": round(time.monotonic() - _START_TIME, 2),
        "python_version": platform.python_version(),
        "opencv_version": cv2.__version__,
        "numpy_version": np.__version__,
    }


@router.get("/status")
def get_status() -> dict:
    """Return combined backend health and camera status."""
    return {
        "backend": get_health(),
        "camera": camera_service.get_status().to_dict(),
    }
