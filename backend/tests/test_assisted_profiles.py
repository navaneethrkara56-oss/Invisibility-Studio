"""Automated tests for Assisted Cloak Detection and Colour Profile persistence."""

from __future__ import annotations

import json
from pathlib import Path

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.cv.color_detector import ColorDetectionConfig, ColorDetector, HSVRange
from app.cv.profile_estimator import SampleRegion, estimate_hsv_profile
from app.services.camera_service import CameraStatus, camera_service
from app.services.photo_service import photo_service
from app.services.processing_service import processing_service
from app.services.profile_service import SCHEMA_VERSION, ProfileService
from app.services.video_service import video_service
from main import app


def test_single_and_multiple_region_sampling() -> None:
    frame = np.full((120, 160, 3), (30, 30, 30), dtype=np.uint8)
    frame[20:60, 20:60] = (0, 200, 0)
    frame[70:110, 100:140] = (10, 215, 10)

    single = estimate_hsv_profile(frame, [SampleRegion(22, 22, 30, 30)])
    assert single["sample_count"] == 900
    assert single["confidence"] > 0.7

    multi = estimate_hsv_profile(
        frame,
        [SampleRegion(22, 22, 30, 30), SampleRegion(102, 72, 30, 30)],
    )
    assert multi["sample_count"] == 1800
    detector = ColorDetector()
    mask = detector.detect(
        frame,
        ColorDetectionConfig(
            preset="custom",
            ranges=[HSVRange(**r) for r in multi["ranges"]],
        ),
    )
    assert np.all(mask[25:55, 25:55] == 255)
    assert np.all(mask[75:105, 105:135] == 255)


def test_red_hue_wrapping_estimation() -> None:
    frame = np.full((100, 120, 3), (20, 20, 20), dtype=np.uint8)
    # Mix low-hue red (H ~ 2) and high-hue crimson red (H ~ 177)
    frame[20:80, 20:55] = (8, 15, 225)
    frame[20:80, 55:95] = (45, 10, 225)

    est = estimate_hsv_profile(frame, [SampleRegion(25, 25, 65, 50)])
    ranges = [HSVRange(**r) for r in est["ranges"]]
    assert len(ranges) == 2

    mask = ColorDetector().detect(
        frame, ColorDetectionConfig(preset="custom", ranges=ranges)
    )
    assert np.all(mask[30:70, 30:50] == 255)
    assert np.all(mask[30:70, 60:90] == 255)


def test_outlier_rejection_and_low_sv_filtering() -> None:
    frame = np.full((100, 100, 3), (0, 200, 0), dtype=np.uint8)  # Green cloak
    # Inject a small dark shadow + blue background sliver inside the sampled box
    frame[10:15, 10:50] = (10, 10, 10)  # Low value/saturation shadow
    frame[15:20, 10:30] = (220, 10, 10)  # Blue outlier

    est = estimate_hsv_profile(frame, [SampleRegion(10, 10, 70, 70)])
    # Resulting range should center around green (H ~ 60), not blue (H ~ 120)
    assert 45.0 <= est["circular_hue_center"] <= 75.0


def test_insufficient_and_invalid_samples_raise() -> None:
    # Dark / low-saturation frame -> insufficient reliable samples
    dark_frame = np.full((80, 80, 3), (20, 20, 20), dtype=np.uint8)
    with pytest.raises(ValueError, match="Insufficient reliable"):
        estimate_hsv_profile(dark_frame, [SampleRegion(10, 10, 40, 40)])

    # Out-of-bounds and invalid rectangles
    with pytest.raises(ValueError, match="cannot be negative"):
        SampleRegion(-1, 0, 10, 10)
    with pytest.raises(ValueError, match="at least 2"):
        SampleRegion(0, 0, 1, 10)
    with pytest.raises(ValueError, match="exceeds image bounds"):
        estimate_hsv_profile(dark_frame, [SampleRegion(50, 50, 40, 40)])


def test_profile_persistence_lifecycle_and_schema(tmp_path: Path) -> None:
    storage = tmp_path / "profiles.json"
    svc = ProfileService(storage_path=storage)

    # Generating or applying does NOT save automatically
    assert svc.list_profiles() == []
    svc.apply_to_studio(
        studio="photo",
        ranges=[HSVRange(35, 85, 80, 255, 60, 255).to_dict()],
        sensitivity=55,
    )
    assert svc.list_profiles() == []
    assert not storage.exists()

    # Explicit save persists with schema version
    saved = svc.save_profile(
        name="Green Cloak",
        ranges=[HSVRange(35, 85, 80, 255, 60, 255).to_dict()],
        sensitivity=55,
        noise_removal=2,
        kernel_size=5,
        edge_feather=1,
    )
    assert saved["schema_version"] == SCHEMA_VERSION
    assert storage.exists()

    # Prevent accidental overwrite
    with pytest.raises(FileExistsError):
        svc.save_profile(
            name="green cloak",
            ranges=[HSVRange(35, 85, 80, 255, 60, 255).to_dict()],
            overwrite=False,
        )

    # Survives restart
    svc_restarted = ProfileService(storage_path=storage)
    listed = svc_restarted.list_profiles()
    assert len(listed) == 1
    assert listed[0]["name"] == "Green Cloak"

    # Rename & Delete
    renamed = svc_restarted.update_profile(saved["id"], name="Studio Green")
    assert renamed["name"] == "Studio Green"
    svc_restarted.delete_profile(saved["id"])
    assert svc_restarted.list_profiles() == []

    # Unsupported future schema version handled safely
    storage.write_text(
        json.dumps({"schema_version": 999, "profiles": []}), encoding="utf-8"
    )
    svc_future = ProfileService(storage_path=storage)
    assert svc_future.list_profiles() == []

    # Invalid profile config rejected
    with pytest.raises(ValueError):
        svc.save_profile(
            name="Bad",
            ranges=[{"h_min": 150, "h_max": 20, "s_min": 0, "s_max": 255, "v_min": 0, "v_max": 255}],
        )


def test_studio_integration_live_photo_video(monkeypatch, tmp_path: Path) -> None:
    # 1. Live Studio integration (frozen frame + apply without stopping camera)
    live_frame = np.full((100, 120, 3), (20, 20, 20), dtype=np.uint8)
    live_frame[20:80, 30:90] = (0, 200, 0)
    monkeypatch.setattr(
        camera_service,
        "get_status",
        lambda: CameraStatus(
            available=True,
            running=True,
            device_index=0,
            owner="live",
            width=120,
            height=100,
            requested_width=120,
            requested_height=100,
            requested_fps=30,
            reported_fps=30.0,
            capture_fps=15.0,
            fps=15.0,
            fallback_notice=None,
            error=None,
        ),
    )
    monkeypatch.setattr(
        camera_service, "get_latest_frame", lambda last_frame_id=0: (1, live_frame)
    )

    svc = ProfileService(storage_path=tmp_path / "p.json")
    frozen = svc.freeze_studio_frame("live")
    assert frozen["width"] == 120 and frozen["height"] == 100
    est = svc.estimate_from_frozen("live", [{"x": 35, "y": 25, "width": 40, "height": 40}])
    mask_jpeg = svc.preview_mask_on_frozen(
        studio="live", ranges=est["ranges"], sensitivity=est["sensitivity"]
    )
    assert len(mask_jpeg) > 0
    svc.apply_to_studio(
        studio="live", ranges=est["ranges"], sensitivity=est["sensitivity"]
    )
    assert processing_service.get_state()["detection"]["preset"] == "custom"

    # 2. Photo Studio integration
    photo_service.load_foreground_array(live_frame, label="test_fg")
    photo_service.load_background_array(
        np.full((100, 120, 3), (180, 140, 40), dtype=np.uint8), label="test_bg"
    )
    svc.freeze_studio_frame("photo")
    p_est = svc.estimate_from_frozen("photo", [{"x": 35, "y": 25, "width": 40, "height": 40}])
    svc.apply_to_studio(studio="photo", ranges=p_est["ranges"])
    p_state = photo_service.process()
    assert p_state["status"]["cloak_detected"] is True

    # 3. Video Studio integration across frames
    vid_path = tmp_path / "vid.mp4"
    writer = cv2.VideoWriter(
        str(vid_path), cv2.VideoWriter_fourcc(*"mp4v"), 15.0, (120, 100)
    )
    for _ in range(5):
        writer.write(live_frame)
    writer.release()

    video_service.load_video(str(vid_path))
    video_service.load_background_array(
        np.full((100, 120, 3), (180, 140, 40), dtype=np.uint8)
    )
    svc.freeze_studio_frame("video", frame_index=2)
    v_est = svc.estimate_from_frozen("video", [{"x": 35, "y": 25, "width": 40, "height": 40}])
    svc.apply_to_studio(studio="video", ranges=v_est["ranges"])
    assert len(video_service.get_frame_preview_jpeg(frame_index=0, mode="invisibility")) > 0
    assert len(video_service.get_frame_preview_jpeg(frame_index=4, mode="invisibility")) > 0
    video_service.cleanup()

    # 4. API route smoke check
    with TestClient(app) as client:
        r = client.get("/profiles")
        assert r.status_code == 200
        assert "profiles" in r.json()
