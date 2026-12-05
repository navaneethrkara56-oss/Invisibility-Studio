"""Deterministic tests for Milestone 7 Live Processed Recording."""

from __future__ import annotations

import queue
import time
from pathlib import Path

import cv2
import numpy as np
import pytest

from app.services.camera_service import CameraStatus, camera_service
from app.services.processing_service import ProcessingService
from app.services.video_service import probe_video_metadata


def _fake_running_camera(width: int = 128, height: int = 96) -> CameraStatus:
    return CameraStatus(
        available=True,
        running=True,
        device_index=0,
        owner="live",
        width=width,
        height=height,
        requested_width=width,
        requested_height=height,
        requested_fps=30,
        reported_fps=30.0,
        capture_fps=15.0,
        fps=15.0,
        fallback_notice=None,
        error=None,
    )


def test_live_recording_requires_calibration_and_active_effect(monkeypatch) -> None:
    svc = ProcessingService()
    try:
        # Camera offline
        with pytest.raises(RuntimeError, match="Start the camera preview"):
            svc.start_live_recording()

        # Camera running, no background
        monkeypatch.setattr(
            camera_service, "get_status", lambda: _fake_running_camera()
        )
        with pytest.raises(ValueError, match="Capture a clean background"):
            svc.start_live_recording()

        # Calibrated, but effect inactive
        bg = np.full((96, 128, 3), (180, 140, 40), dtype=np.uint8)
        svc.set_background_frame_for_testing(bg)
        with pytest.raises(ValueError, match="Start the invisibility effect"):
            svc.start_live_recording()
    finally:
        svc.cleanup()


def test_live_recording_records_only_processed_frames_and_keeps_effect_running(
    monkeypatch, tmp_path: Path
) -> None:
    monkeypatch.setattr(
        camera_service, "get_status", lambda: _fake_running_camera(128, 96)
    )
    svc = ProcessingService()
    try:
        bg = np.full((96, 128, 3), (200, 140, 40), dtype=np.uint8)
        svc.set_background_frame_for_testing(bg)
        svc.update_config(preset="red")
        svc.start_effect()

        rec = svc.start_live_recording()
        assert rec["state"] == "recording"

        # Feed foreground frames containing a red cloak block through process_frame()
        fg = np.full((96, 128, 3), (30, 150, 30), dtype=np.uint8)
        fg[24:72, 32:96] = (0, 0, 220)
        for _ in range(10):
            out, _, _ = svc.process_frame(fg)
            assert out.shape == (96, 128, 3)
            time.sleep(0.01)

        final_rec = svc.stop_live_recording()
        assert final_rec["state"] == "recorded"
        assert final_rec["frame_count"] == 10
        assert final_rec["file_size_bytes"] > 0

        # Stopping recording must NOT stop the invisibility effect
        state = svc.get_state()
        assert state["effect_active"] is True
        assert state["preview_mode"] == "invisibility"

        # Exported MP4 must be valid and contain the composited background, not raw red cloak
        exported = tmp_path / "live_out.mp4"
        svc.export_live_recording(str(exported))
        meta = probe_video_metadata(exported)
        assert meta["width"] == 128
        assert meta["height"] == 96
        assert meta["frame_count"] == 10

        cap = cv2.VideoCapture(str(exported))
        ok, decoded = cap.read()
        cap.release()
        assert ok and decoded is not None
        # Center pixel was red cloak in fg; in recorded MP4 it must be blue-ish background (B > R)
        b, _g, r = decoded[48, 64]
        assert int(b) > int(r) + 50

        # Discard deletes temp file
        temp_path = svc.get_live_recording_path()
        assert temp_path.exists()
        discarded = svc.discard_live_recording()
        assert discarded["state"] == "idle"
        assert not temp_path.exists()
    finally:
        svc.cleanup()


def test_live_recording_dropped_frames_when_queue_full(monkeypatch) -> None:
    monkeypatch.setattr(
        camera_service, "get_status", lambda: _fake_running_camera(64, 48)
    )
    svc = ProcessingService()
    try:
        bg = np.full((48, 64, 3), (120, 120, 120), dtype=np.uint8)
        svc.set_background_frame_for_testing(bg)
        svc.start_effect()

        # Simulate an active recording whose bounded queue is already full
        full_q: queue.Queue = queue.Queue(maxsize=1)
        full_q.put_nowait(np.zeros((48, 64, 3), dtype=np.uint8))
        svc._record_state = "recording"
        svc._record_queue = full_q
        svc._record_dropped_frames = 0

        fg = np.full((48, 64, 3), (20, 20, 20), dtype=np.uint8)
        svc.process_frame(fg)
        svc.process_frame(fg)

        assert svc._record_dropped_frames == 2
        svc._record_state = "idle"
        svc._record_queue = None
    finally:
        svc.cleanup()


def test_live_recording_handles_camera_disconnect_safely(monkeypatch) -> None:
    running = True
    monkeypatch.setattr(
        camera_service,
        "get_status",
        lambda: _fake_running_camera(64, 48)
        if running
        else CameraStatus(
            available=False,
            running=False,
            device_index=None,
            owner=None,
            width=0,
            height=0,
            requested_width=64,
            requested_height=48,
            requested_fps=30,
            reported_fps=0.0,
            capture_fps=0.0,
            fps=0.0,
            fallback_notice=None,
            error="Disconnected",
        ),
    )
    svc = ProcessingService()
    try:
        bg = np.full((48, 64, 3), (120, 120, 120), dtype=np.uint8)
        svc.set_background_frame_for_testing(bg)
        svc.start_effect()
        svc.start_live_recording()

        # Simulate disconnect
        running = False
        state = svc.get_state()
        assert state["calibration"]["calibrated"] is False
        assert state["effect_active"] is False
        assert state["recording"]["state"] == "error"
        assert "disconnected" in state["recording"]["error"].lower()
    finally:
        svc.cleanup()


def test_live_recording_handles_encoder_failure(monkeypatch, tmp_path: Path) -> None:
    monkeypatch.setattr(
        camera_service, "get_status", lambda: _fake_running_camera(64, 48)
    )
    monkeypatch.setattr(
        "app.services.processing_service.resolve_ffmpeg_path", lambda: None
    )

    class BrokenWriter:
        def isOpened(self) -> bool:
            return False

        def release(self) -> None:
            return None

    monkeypatch.setattr(
        "app.services.processing_service.cv2.VideoWriter",
        lambda *_args, **_kwargs: BrokenWriter(),
    )

    svc = ProcessingService()
    try:
        bg = np.full((48, 64, 3), (120, 120, 120), dtype=np.uint8)
        svc.set_background_frame_for_testing(bg)
        svc.start_effect()
        svc.start_live_recording()

        deadline = time.monotonic() + 2.0
        while time.monotonic() < deadline:
            st = svc.get_state()["recording"]
            if st["state"] == "error":
                break
            time.sleep(0.05)

        rec = svc.get_state()["recording"]
        assert rec["state"] == "error"
        assert "Encoder error" in rec["error"]
    finally:
        svc.cleanup()
