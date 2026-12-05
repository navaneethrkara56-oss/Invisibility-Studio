"""Deterministic tests for CaptureService, Photo webcam integration, and Video Studio."""

from __future__ import annotations

import shutil
import subprocess
import time
from pathlib import Path

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.services.camera_service import CameraStatus, camera_service
from app.services.capture_service import CaptureService, capture_service
from app.services.video_service import VideoService, probe_video_metadata
from main import app


def _make_synthetic_video(
    path: Path, width: int = 128, height: int = 96, frames: int = 12, fps: float = 15.0
) -> None:
    fourcc = cv2.VideoWriter_fourcc(*"mp4v")
    writer = cv2.VideoWriter(str(path), fourcc, fps, (width, height))
    assert writer.isOpened()
    for i in range(frames):
        frame = np.full((height, width, 3), (25, 25, 25), dtype=np.uint8)
        # Moving red cloak square
        x0 = 10 + i * 3
        frame[20:60, x0 : x0 + 30] = (0, 0, 220)
        writer.write(frame)
    writer.release()


def test_capture_service_still_and_photo_integration(monkeypatch, tmp_path: Path) -> None:
    fake_frame = np.full((80, 100, 3), (0, 0, 220), dtype=np.uint8)
    fake_status = CameraStatus(
        available=True,
        running=True,
        device_index=0,
        owner="photo",
        width=100,
        height=80,
        requested_width=100,
        requested_height=80,
        requested_fps=30,
        reported_fps=30.0,
        capture_fps=30.0,
        fps=30.0,
        fallback_notice=None,
        error=None,
    )

    monkeypatch.setattr(camera_service, "get_status", lambda: fake_status)
    monkeypatch.setattr(
        camera_service, "get_latest_frame", lambda last_frame_id=0: (1, fake_frame)
    )

    snap = capture_service.capture_still()
    assert snap["width"] == 100
    assert snap["height"] == 80

    bg_path = tmp_path / "bg.png"
    cv2.imwrite(str(bg_path), np.full((80, 100, 3), (180, 140, 40), dtype=np.uint8))

    with TestClient(app) as client:
        r_prev = client.get(f"/capture/still/{snap['snapshot_id']}/preview")
        assert r_prev.status_code == 200
        assert r_prev.headers["content-type"] == "image/jpeg"

        r_use = client.post(
            "/photo/use-capture/foreground",
            json={"snapshot_id": snap["snapshot_id"]},
        )
        assert r_use.status_code == 200
        assert r_use.json()["foreground"]["width"] == 100

        r_bg = client.post("/photo/import/background", json={"file_path": str(bg_path)})
        assert r_bg.status_code == 200
        assert r_bg.json()["can_process"] is True

        client.post("/photo/config", json={"preset": "red"})
        r_proc = client.post("/photo/process")
        assert r_proc.status_code == 200
        assert r_proc.json()["status"]["cloak_detected"] is True


def test_capture_ownership_conflict_and_force_switch(monkeypatch) -> None:
    svc = CaptureService()
    live_status = CameraStatus(
        available=True,
        running=True,
        device_index=0,
        owner="live",
        width=1280,
        height=720,
        requested_width=1280,
        requested_height=720,
        requested_fps=30,
        reported_fps=30.0,
        capture_fps=15.0,
        fps=15.0,
        fallback_notice=None,
        error=None,
    )
    photo_status = CameraStatus(**{**live_status.to_dict(), "owner": "photo"})

    monkeypatch.setattr(camera_service, "get_status", lambda: live_status)
    monkeypatch.setattr(camera_service, "start", lambda **_kwargs: photo_status)

    with pytest.raises(PermissionError, match="Live Studio"):
        svc.claim_camera(owner="photo", force=False)

    claimed = svc.claim_camera(owner="photo", force=True)
    assert claimed["owner"] == "photo"


def test_video_import_validation_and_dimension_mismatch(tmp_path: Path) -> None:
    svc = VideoService()
    try:
        # Unsupported extension
        bad_ext = tmp_path / "clip.txt"
        bad_ext.write_text("invalid", encoding="utf-8")
        with pytest.raises(ValueError, match="Unsupported video format"):
            svc.load_video(str(bad_ext))

        # Corrupt MP4
        corrupt = tmp_path / "corrupt.mp4"
        corrupt.write_bytes(b"corrupt-mp4-data")
        with pytest.raises(ValueError, match="Unable to open video"):
            svc.load_video(str(corrupt))

        # Valid MP4 + mismatched background
        vid_path = tmp_path / "valid.mp4"
        bg_path = tmp_path / "wrong_bg.png"
        _make_synthetic_video(vid_path, width=128, height=96, frames=8)
        cv2.imwrite(str(bg_path), np.zeros((120, 160, 3), dtype=np.uint8))

        state1 = svc.load_video(str(vid_path))
        assert state1["video"]["width"] == 128
        assert state1["video"]["height"] == 96
        assert state1["video"]["frame_count"] >= 8

        state2 = svc.load_background_file(str(bg_path))
        assert state2["dimensions_match"] is False
        assert state2["can_process"] is False
        assert "Dimension mismatch" in state2["dimension_error"]
    finally:
        svc.cleanup()


def test_video_preview_modes_and_export_with_audio(tmp_path: Path) -> None:
    svc = VideoService()
    try:
        vid_raw = tmp_path / "raw.mp4"
        vid_with_audio = tmp_path / "with_audio.mp4"
        bg_path = tmp_path / "bg.png"
        out_path = tmp_path / "exported.mp4"

        _make_synthetic_video(vid_raw, width=128, height=96, frames=10, fps=15.0)
        bg = np.full((96, 128, 3), (200, 140, 40), dtype=np.uint8)
        cv2.imwrite(str(bg_path), bg)

        ffmpeg_exe = shutil.which("ffmpeg")
        source_video = vid_raw
        if ffmpeg_exe:
            # Mux a synthetic silent AAC audio track to verify audio preservation.
            cmd = [
                ffmpeg_exe,
                "-y",
                "-i",
                str(vid_raw),
                "-f",
                "lavfi",
                "-i",
                "anullsrc=channel_layout=stereo:sample_rate=44100",
                "-shortest",
                "-c:v",
                "copy",
                "-c:a",
                "aac",
                str(vid_with_audio),
            ]
            res = subprocess.run(cmd, capture_output=True, check=False)
            if res.returncode == 0 and vid_with_audio.exists():
                source_video = vid_with_audio

        svc.load_video(str(source_video))
        svc.load_background_file(str(bg_path))
        svc.update_config(preset="red")

        for mode in ("original", "mask", "overlay", "invisibility"):
            jpeg = svc.get_frame_preview_jpeg(frame_index=2, mode=mode)
            assert len(jpeg) > 0

        # Cannot overwrite source video
        with pytest.raises(ValueError, match="Cannot overwrite"):
            svc.start_export(str(source_video))

        svc.start_export(str(out_path))
        deadline = time.monotonic() + 15.0
        while time.monotonic() < deadline:
            st = svc.get_state()["export"]
            if st["status"] in ("completed", "error", "cancelled"):
                break
            time.sleep(0.1)

        final_export = svc.get_state()["export"]
        assert final_export["status"] == "completed"
        assert out_path.exists()

        out_meta = probe_video_metadata(out_path)
        assert out_meta["width"] == 128
        assert out_meta["height"] == 96
        assert out_meta["frame_count"] == 10
        if source_video == vid_with_audio:
            assert out_meta["has_audio"] is True
    finally:
        svc.cleanup()


def test_video_temp_source_cleanup(tmp_path: Path) -> None:
    svc = VideoService()
    temp_vid = tmp_path / "temp_cam.mp4"
    _make_synthetic_video(temp_vid, width=96, height=72, frames=5)

    state = svc.load_video(str(temp_vid), source_type="webcam", is_temp=True)
    adopted_path = Path(state["video"]["path"])
    assert adopted_path.exists()

    svc.cleanup()
    assert not adopted_path.exists()
