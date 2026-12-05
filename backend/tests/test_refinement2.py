"""Automated tests for Refinement 2: Spatial Filtering, Interference, and Lighting Monitoring."""

from __future__ import annotations

import json
from pathlib import Path

import cv2
import numpy as np

from app.cv.lighting_monitor import (
    LightingMonitor,
    compute_lighting_baseline,
)
from app.cv.mask_processor import MaskProcessor, MaskRefinementConfig
from app.cv.profile_estimator import SampleRegion
from app.services.camera_service import CameraStatus, camera_service
from app.services.photo_service import PhotoService
from app.services.processing_service import ProcessingService
from app.services.profile_service import SCHEMA_VERSION, ProfileService
from app.services.video_service import VideoService


def test_spatial_filtering_isolated_disconnected_and_thin_regions() -> None:
    processor = MaskProcessor()
    mask = np.zeros((160, 200), dtype=np.uint8)
    # Large cloak region (40x50 = 2000 px)
    mask[20:60, 20:70] = 255
    # Second large disconnected cloak region (30x30 = 900 px)
    mask[90:120, 120:150] = 255
    # Thin irregular strip (2x40 = 80 px)
    mask[10:50, 170:172] = 255
    # Tiny isolated noise (4x4 = 16 px)
    mask[140:144, 10:14] = 255

    mask_before = mask.copy()

    # With min_component_area=150 and noise_removal=0: removes tiny 16px & 80px, keeps both large regions
    filtered, sec_mask, analysis = processor.refine_with_analysis(
        mask,
        MaskRefinementConfig(
            noise_removal=0,
            kernel_size=3,
            min_component_area=150,
            spatial_filtering_enabled=True,
        ),
    )
    assert np.array_equal(mask, mask_before)  # Input never mutated
    assert analysis["component_count"] == 2
    assert analysis["removed_component_count"] == 2
    assert np.all(filtered[25:55, 25:65] == 255)
    assert np.all(filtered[95:115, 125:145] == 255)
    assert np.all(filtered[140:144, 10:14] == 0)
    assert sec_mask is not None

    # Unfiltered mode preserves even the tiny and thin regions
    unfiltered, _, unfilt_analysis = processor.refine_with_analysis(
        mask,
        MaskRefinementConfig(
            noise_removal=0,
            kernel_size=3,
            min_component_area=150,
            spatial_filtering_enabled=False,
        ),
    )
    assert unfilt_analysis["component_count"] == 4
    assert unfilt_analysis["removed_component_count"] == 0
    assert np.all(unfiltered[10:50, 170:172] == 255)


def test_interference_warnings_for_disconnected_high_coverage_and_isolated() -> None:
    processor = MaskProcessor()
    cfg = MaskRefinementConfig(noise_removal=0, kernel_size=3, min_component_area=50)

    # 1. Clean single cloak -> no warning
    clean = np.zeros((100, 100), dtype=np.uint8)
    clean[20:60, 20:60] = 255
    _, _, clean_info = processor.refine_with_analysis(clean, cfg)
    assert clean_info["interference_warning"] is False

    # 2. Multiple disconnected regions (>= 3 total, >= 2 secondary) -> warning
    multi = np.zeros((120, 120), dtype=np.uint8)
    multi[10:40, 10:40] = 255
    multi[10:35, 70:95] = 255
    multi[70:95, 40:65] = 255
    _, _, multi_info = processor.refine_with_analysis(multi, cfg)
    assert multi_info["interference_warning"] is True
    assert "disconnected" in multi_info["interference_message"].lower()

    # 3. High coverage (>= 55%) -> warning
    high_cov = np.full((100, 100), 255, dtype=np.uint8)
    high_cov[0:20, 0:20] = 0
    _, _, high_info = processor.refine_with_analysis(high_cov, cfg)
    assert high_info["interference_warning"] is True
    assert "coverage" in high_info["interference_message"].lower()

    # 4. Many small isolated detections (>= 4) -> warning
    scattered = np.zeros((120, 120), dtype=np.uint8)
    for i in range(5):
        scattered[10 + i * 20 : 20 + i * 20, 10:20] = 255  # 10x10 = 100 px (< 600)
    _, _, scat_info = processor.refine_with_analysis(scattered, cfg)
    assert scat_info["interference_warning"] is True


def test_lighting_monitor_baseline_confirmation_and_recalibration() -> None:
    base_frame = np.full((100, 160, 3), (110, 110, 110), dtype=np.uint8)
    baseline = compute_lighting_baseline(
        base_frame, exclude_regions=[SampleRegion(20, 20, 30, 30)]
    )
    assert baseline.source == "outside_regions"

    monitor = LightingMonitor(confirm_frames=4)
    monitor.set_baseline(baseline)

    # Stable lighting -> no warning
    for _ in range(6):
        st = monitor.evaluate(base_frame)
        assert st["warning_active"] is False

    # Temporary 2-frame fluctuation -> no persistent warning
    bright = np.full((100, 160, 3), (220, 220, 220), dtype=np.uint8)
    for _ in range(2):
        st = monitor.evaluate(bright)
        assert st["warning_active"] is False
    for _ in range(3):
        st = monitor.evaluate(base_frame)
        assert st["warning_active"] is False

    # Sustained brightness increase -> triggers after confirmation
    for _ in range(8):
        st = monitor.evaluate(bright)
    assert st["warning_active"] is True
    assert "recalibrating" in st["message"].lower()

    # Recalibrating baseline suppresses warning immediately
    monitor.set_baseline(compute_lighting_baseline(bright))
    assert monitor.get_status()["warning_active"] is False

    # Sustained brightness decrease -> triggers
    dark = np.full((100, 160, 3), (20, 20, 20), dtype=np.uint8)
    for _ in range(8):
        st = monitor.evaluate(dark)
    assert st["warning_active"] is True

    # Colour-temperature shift (warm vs cool) -> triggers
    monitor.set_baseline(baseline)
    warm = np.full((100, 160, 3), (60, 110, 165), dtype=np.uint8)
    for _ in range(8):
        st = monitor.evaluate(warm)
    assert st["warning_active"] is True


def test_v1_profile_migration_compatibility(tmp_path: Path) -> None:
    storage = tmp_path / "profiles.json"
    v1_payload = {
        "schema_version": 1,
        "profiles": [
            {
                "id": "legacy123",
                "name": "Legacy Green",
                "schema_version": 1,
                "ranges": [
                    {
                        "h_min": 35,
                        "h_max": 85,
                        "s_min": 80,
                        "s_max": 255,
                        "v_min": 60,
                        "v_max": 255,
                    }
                ],
                "sensitivity": 50,
                "noise_removal": 2,
                "kernel_size": 5,
                "edge_feather": 0,
                "created_at": "2026-12-01T00:00:00Z",
                "updated_at": "2026-12-01T00:00:00Z",
            }
        ],
    }
    storage.write_text(json.dumps(v1_payload), encoding="utf-8")

    svc = ProfileService(storage_path=storage)
    profiles = svc.list_profiles()
    assert len(profiles) == 1
    assert profiles[0]["schema_version"] == SCHEMA_VERSION
    assert profiles[0]["min_component_area"] == 150
    assert profiles[0]["spatial_filtering_enabled"] is True
    assert profiles[0]["lighting_baseline"] is None


def test_studio_integration_with_spatial_and_lighting(monkeypatch, tmp_path: Path) -> None:
    # Live Studio continues recording & preview during lighting warning without mutating HSV
    monkeypatch.setattr(
        camera_service,
        "get_status",
        lambda: CameraStatus(
            available=True,
            running=True,
            device_index=0,
            owner="live",
            width=128,
            height=96,
            requested_width=128,
            requested_height=96,
            requested_fps=30,
            reported_fps=30.0,
            capture_fps=15.0,
            fps=15.0,
            fallback_notice=None,
            error=None,
        ),
    )

    live_svc = ProcessingService()
    try:
        bg = np.full((96, 128, 3), (110, 110, 110), dtype=np.uint8)
        live_svc.set_background_frame_for_testing(bg)
        live_svc.set_lighting_baseline(compute_lighting_baseline(bg))
        live_svc.update_config(preset="red")
        live_svc.start_effect()
        live_svc.start_live_recording()

        # Feed bright frames to trigger lighting warning while recording
        bright_fg = np.full((96, 128, 3), (220, 220, 220), dtype=np.uint8)
        bright_fg[20:70, 30:90] = (0, 0, 220)
        for _ in range(8):
            live_svc.process_frame(bright_fg)

        st = live_svc.get_state()
        assert st["lighting"]["warning_active"] is True
        assert st["recording"]["state"] == "recording"
        assert st["detection"]["preset"] == "red"  # HSV never altered automatically
        live_svc.stop_live_recording()
    finally:
        live_svc.cleanup()

    # Photo Studio uses spatial filtering & reports interference
    photo_svc = PhotoService()
    fg = np.full((80, 100, 3), (20, 20, 20), dtype=np.uint8)
    fg[20:60, 20:60] = (0, 0, 220)
    photo_svc.load_foreground_array(fg)
    photo_svc.load_background_array(np.full((80, 100, 3), (150, 150, 50), dtype=np.uint8))
    photo_svc.update_config(preset="red", min_component_area=100)
    p_state = photo_svc.process()
    assert p_state["interference"]["component_count"] == 1

    # Video Studio applies spatial filtering & lighting monitoring without interrupting playback
    vid_path = tmp_path / "ref2.mp4"
    writer = cv2.VideoWriter(
        str(vid_path), cv2.VideoWriter_fourcc(*"mp4v"), 15.0, (100, 80)
    )
    for _ in range(6):
        writer.write(fg)
    writer.release()

    vid_svc = VideoService()
    try:
        vid_svc.load_video(str(vid_path))
        vid_svc.load_background_array(np.full((80, 100, 3), (150, 150, 50), dtype=np.uint8))
        vid_svc.set_lighting_baseline(compute_lighting_baseline(bg))
        vid_svc.update_config(preset="red", min_component_area=100)
        for idx in range(6):
            jpeg = vid_svc.get_frame_preview_jpeg(frame_index=idx, mode="invisibility")
            assert len(jpeg) > 0
        v_state = vid_svc.get_state()
        assert v_state["interference"]["component_count"] == 1
        assert v_state["lighting"]["has_baseline"] is True
    finally:
        vid_svc.cleanup()
