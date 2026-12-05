"""Deterministic tests for BackgroundCompositor, calibration validation, and ProcessingService."""

from __future__ import annotations

import numpy as np
import pytest

from app.cv.background_compositor import BackgroundCompositor
from app.services.camera_service import camera_service
from app.services.processing_service import (
    ProcessingService,
    validate_and_compute_background,
)


def test_background_capture_dimensions_and_median() -> None:
    frames = [
        np.full((60, 80, 3), 100, dtype=np.uint8),
        np.full((60, 80, 3), 102, dtype=np.uint8),
        np.full((60, 80, 3), 101, dtype=np.uint8),
    ]
    # Add a single-frame transient spike to verify median rejects it
    frames[1][10:15, 10:15] = 200

    bg, stability = validate_and_compute_background(frames)
    assert bg.shape == (60, 80, 3)
    assert bg.dtype == np.uint8
    assert stability < 5.0
    assert np.all(bg[10:15, 10:15] == 101)


def test_background_stability_validation_rejects_heavy_movement() -> None:
    f1 = np.zeros((60, 80, 3), dtype=np.uint8)
    f2 = np.full((60, 80, 3), 240, dtype=np.uint8)
    f3 = np.zeros((60, 80, 3), dtype=np.uint8)

    with pytest.raises(ValueError, match="rejected"):
        validate_and_compute_background([f1, f2, f3])


def test_compositor_replaces_white_and_preserves_black() -> None:
    compositor = BackgroundCompositor()
    frame = np.full((40, 40, 3), (10, 20, 200), dtype=np.uint8)
    bg = np.full((40, 40, 3), (200, 150, 30), dtype=np.uint8)

    mask = np.zeros((40, 40), dtype=np.uint8)
    mask[10:30, 10:30] = 255

    frame_copy = frame.copy()
    bg_copy = bg.copy()

    output = compositor.composite(frame, mask, bg)

    assert np.array_equal(output[10:30, 10:30], bg[10:30, 10:30])
    assert np.array_equal(output[0:10, 0:10], frame[0:10, 0:10])
    # Inputs must remain unmodified
    assert np.array_equal(frame, frame_copy)
    assert np.array_equal(bg, bg_copy)


def test_compositor_partial_mask_and_edge_feathering() -> None:
    compositor = BackgroundCompositor()
    frame = np.zeros((20, 20, 3), dtype=np.uint8)
    bg = np.full((20, 20, 3), 200, dtype=np.uint8)
    mask = np.full((20, 20), 128, dtype=np.uint8)

    output = compositor.composite(frame, mask, bg)
    # 128 / 255 * 200 ≈ 100
    assert 98 <= int(output[10, 10, 0]) <= 102


def test_compositor_invalid_dimensions_raise() -> None:
    compositor = BackgroundCompositor()
    frame = np.zeros((40, 40, 3), dtype=np.uint8)
    wrong_bg = np.zeros((60, 40, 3), dtype=np.uint8)
    valid_mask = np.zeros((40, 40), dtype=np.uint8)
    wrong_mask = np.zeros((20, 20), dtype=np.uint8)

    with pytest.raises(ValueError, match="Dimension mismatch"):
        compositor.composite(frame, valid_mask, wrong_bg)

    with pytest.raises(ValueError, match="Mask dimensions"):
        compositor.composite(frame, wrong_mask, frame)


def test_missing_background_disables_effect() -> None:
    service = ProcessingService()
    with pytest.raises(ValueError, match="No background reference"):
        service.start_effect()

    with pytest.raises(ValueError, match="without a calibrated background"):
        service.update_config(preview_mode="invisibility")


def test_calibration_invalidated_on_camera_session_change(monkeypatch) -> None:
    service = ProcessingService()
    bg = np.full((120, 160, 3), 80, dtype=np.uint8)
    service.set_background_frame_for_testing(bg, device_index=0)

    # Simulate active camera session mismatch
    class FakeStatus:
        running = True
        width = 160
        height = 120
        device_index = 0

    monkeypatch.setattr(camera_service, "get_status", lambda: FakeStatus())
    service._background_camera_session_id = -999

    state = service.get_state()
    assert state["calibration"]["calibrated"] is False
    assert state["calibration"]["error"] is not None
    assert state["effect_active"] is False


def test_processing_service_invisibility_integration(monkeypatch) -> None:
    class FakeRunningCamera:
        running = True
        width = 100
        height = 100
        device_index = 0

    monkeypatch.setattr(camera_service, "get_status", lambda: FakeRunningCamera())

    service = ProcessingService()

    # Clean background has a distinct blue-ish pattern
    bg = np.full((100, 100, 3), (180, 120, 40), dtype=np.uint8)
    service.set_background_frame_for_testing(bg, device_index=0)

    # Changing cloak colour must NOT invalidate calibration
    service.update_config(preset="red")
    assert service._background_frame is not None

    state = service.start_effect()
    assert state["effect_active"] is True
    assert state["preview_mode"] == "invisibility"

    # Foreground has a green person/region and a red cloak block
    fg = np.full((100, 100, 3), (30, 160, 30), dtype=np.uint8)
    fg[25:75, 25:75] = (0, 0, 220)  # Red cloak

    output, mask, status = service.process_frame(fg)
    assert status["cloak_detected"] is True
    assert np.all(mask[30:70, 30:70] == 255)
    # Cloak center replaced by background
    assert np.array_equal(output[50, 50], bg[50, 50])
    # Non-cloak corner preserved from foreground
    assert np.array_equal(output[5, 5], fg[5, 5])
