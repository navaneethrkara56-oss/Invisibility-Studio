"""Deterministic tests for HSV colour detection, mask refinement, and ProcessingService."""

from __future__ import annotations

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.cv.color_detector import (
    ColorDetectionConfig,
    ColorDetector,
    HSVRange,
    get_preset_ranges,
    hsv_ranges_from_bgr,
)
from app.cv.mask_processor import MaskProcessor, MaskRefinementConfig
from app.services.processing_service import ProcessingService
from main import app


def _make_solid_bgr(width: int, height: int, bgr: tuple[int, int, int]) -> np.ndarray:
    img = np.zeros((height, width, 3), dtype=np.uint8)
    img[:, :] = bgr
    return img


@pytest.mark.parametrize(
    ("preset", "bgr"),
    [
        ("red", (0, 0, 220)),
        ("green", (0, 200, 0)),
        ("blue", (220, 0, 0)),
        ("yellow", (0, 220, 220)),
        ("magenta", (210, 0, 210)),
        ("cyan", (210, 210, 0)),
    ],
)
def test_all_color_presets_detect_target_region(
    preset: str, bgr: tuple[int, int, int]
) -> None:
    detector = ColorDetector()
    frame = _make_solid_bgr(120, 80, (20, 20, 20))
    frame[20:60, 30:90] = bgr

    cfg = ColorDetectionConfig(preset=preset, ranges=get_preset_ranges(preset))
    mask = detector.detect(frame, cfg)

    assert mask.shape == (80, 120)
    assert mask.dtype == np.uint8
    assert set(np.unique(mask).tolist()).issubset({0, 255})
    assert np.all(mask[20:60, 30:90] == 255)
    assert np.all(mask[:15, :] == 0)


def test_red_hue_wraparound_detects_both_ends() -> None:
    detector = ColorDetector()
    frame = _make_solid_bgr(120, 60, (15, 15, 15))
    # Low-hue red (H ~ 2) and high-hue crimson red (H ~ 176)
    frame[10:50, 10:50] = (10, 20, 220)
    frame[10:50, 70:110] = (60, 10, 220)

    cfg = ColorDetectionConfig(preset="red", ranges=get_preset_ranges("red"))
    mask = detector.detect(frame, cfg)

    assert np.all(mask[10:50, 10:50] == 255)
    assert np.all(mask[10:50, 70:110] == 255)


def test_custom_hsv_ranges_and_bgr_conversion() -> None:
    detector = ColorDetector()
    # Custom orange-ish colour
    ranges = hsv_ranges_from_bgr(b=20, g=120, r=240)
    cfg = ColorDetectionConfig(preset="custom", ranges=ranges)

    frame = _make_solid_bgr(100, 100, (10, 10, 10))
    frame[25:75, 25:75] = (20, 120, 240)
    mask = detector.detect(frame, cfg)

    assert np.all(mask[25:75, 25:75] == 255)
    assert np.all(mask[0:20, 0:20] == 0)


def test_empty_mask_when_selected_color_absent() -> None:
    detector = ColorDetector()
    frame = _make_solid_bgr(100, 80, (220, 20, 20))  # Pure blue frame
    cfg = ColorDetectionConfig(preset="green", ranges=get_preset_ranges("green"))
    mask = detector.detect(frame, cfg)

    assert mask.shape == (80, 100)
    assert int(np.count_nonzero(mask)) == 0


def test_morphological_noise_removal_preserves_cloak_removes_speckles() -> None:
    processor = MaskProcessor()
    mask = np.zeros((100, 100), dtype=np.uint8)
    # Large cloak region
    mask[30:80, 30:80] = 255
    # Isolated 1-pixel noise speckles
    mask[5, 5] = 255
    mask[10, 90] = 255
    mask[90, 10] = 255

    refined = processor.refine(
        mask, MaskRefinementConfig(noise_removal=2, kernel_size=5, edge_feather=0)
    )

    assert refined.shape == mask.shape
    assert set(np.unique(refined).tolist()).issubset({0, 255})
    assert refined[5, 5] == 0
    assert refined[10, 90] == 0
    assert refined[90, 10] == 0
    assert np.all(refined[35:75, 35:75] == 255)


def test_invalid_and_out_of_range_settings_raise() -> None:
    with pytest.raises(ValueError):
        HSVRange(h_min=-1, h_max=10, s_min=0, s_max=255, v_min=0, v_max=255)
    with pytest.raises(ValueError):
        HSVRange(h_min=100, h_max=50, s_min=0, s_max=255, v_min=0, v_max=255)
    with pytest.raises(ValueError):
        ColorDetectionConfig(preset="invalid_color")
    with pytest.raises(ValueError):
        ColorDetectionConfig(preset="red", sensitivity=150)
    with pytest.raises(ValueError):
        MaskRefinementConfig(kernel_size=4)  # Even kernel size rejected

    with TestClient(app) as client:
        resp = client.post("/processing/config", json={"kernel_size": 4})
        assert resp.status_code == 400
        resp2 = client.post("/processing/config", json={"sensitivity": 120})
        assert resp2.status_code == 422


def test_processing_service_integration_modes() -> None:
    service = ProcessingService()
    frame = _make_solid_bgr(160, 120, (30, 30, 30))
    frame[30:90, 40:120] = (0, 0, 220)  # Red cloak block

    service.update_config(preset="red", preview_mode="mask")
    out_mask, mask, status = service.process_frame(frame)
    assert out_mask.shape == frame.shape
    assert mask.shape == (120, 160)
    assert status["cloak_detected"] is True
    assert status["coverage_percent"] > 20.0

    service.update_config(preview_mode="overlay")
    out_overlay, _, _ = service.process_frame(frame)
    assert out_overlay.shape == frame.shape
    assert not np.array_equal(out_overlay, frame)

    service.update_config(preview_mode="original")
    out_orig, _, _ = service.process_frame(frame)
    assert np.array_equal(out_orig, frame)

    # Absent colour reports cloak_detected=False
    service.update_config(preset="blue")
    _, _, absent_status = service.process_frame(frame)
    assert absent_status["cloak_detected"] is False
    assert absent_status["coverage_percent"] == 0.0
