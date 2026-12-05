"""API and CameraService unit tests for Milestones 1 and 2."""

from __future__ import annotations

import time

import cv2
import numpy as np
from fastapi.testclient import TestClient

from app.services.camera_service import CameraService
from main import app


class FakeVideoCapture:
    """Deterministic fake VideoCapture for testing camera lifecycle and fallbacks."""

    def __init__(
        self,
        actual_width: int = 1280,
        actual_height: int = 720,
        reported_fps: float = 30.0,
        fail_after_reads: int | None = None,
    ) -> None:
        self.actual_width = actual_width
        self.actual_height = actual_height
        self.reported_fps = reported_fps
        self.fail_after_reads = fail_after_reads
        self.read_count = 0
        self.released = False

    def isOpened(self) -> bool:
        return not self.released

    def set(self, _prop: int, _value: float) -> bool:
        return True

    def get(self, prop: int) -> float:
        if prop == cv2.CAP_PROP_FPS:
            return self.reported_fps
        return 0.0

    def getBackendName(self) -> str:
        return "FAKE"

    def read(self) -> tuple[bool, np.ndarray | None]:
        if self.released:
            return False, None
        self.read_count += 1
        if self.fail_after_reads is not None and self.read_count > self.fail_after_reads:
            return False, None
        frame = np.zeros((self.actual_height, self.actual_width, 3), dtype=np.uint8)
        return True, frame

    def release(self) -> None:
        self.released = True


def test_health_endpoint() -> None:
    with TestClient(app) as client:
        response = client.get("/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "ok"
    assert data["version"] == "0.1.0"
    assert "opencv_version" in data
    assert "numpy_version" in data


def test_status_endpoint() -> None:
    with TestClient(app) as client:
        response = client.get("/status")
    assert response.status_code == 200
    data = response.json()
    assert data["backend"]["status"] == "ok"
    assert "camera" in data
    assert "running" in data["camera"]


def test_camera_unavailable_handling(monkeypatch) -> None:
    """Verify CameraService reports a clear unavailable state when no camera opens."""

    class FakeClosedCapture:
        def isOpened(self) -> bool:
            return False

        def release(self) -> None:
            return None

    service = CameraService()
    monkeypatch.setattr(service, "_open_capture", lambda _idx: FakeClosedCapture())

    devices = service.list_devices(max_indices=2)
    assert devices == []

    status = service.start(device_index=0)
    assert status.available is False
    assert status.running is False
    assert status.device_index is None
    assert status.error is not None
    assert "Unable to open camera" in status.error


def test_camera_stop_is_safe_when_idle() -> None:
    service = CameraService()
    status = service.stop()
    assert status.running is False
    assert status.device_index is None


def test_camera_no_redundant_restart_and_clean_switch(monkeypatch) -> None:
    open_calls: list[int] = []
    created_caps: list[FakeVideoCapture] = []

    def fake_open(index: int) -> FakeVideoCapture:
        open_calls.append(index)
        cap = FakeVideoCapture(1280, 720, 30.0)
        created_caps.append(cap)
        return cap

    service = CameraService()
    monkeypatch.setattr(service, "_open_capture", fake_open)

    try:
        s1 = service.start(device_index=0, width=1280, height=720, fps=30)
        assert s1.running is True
        assert len(open_calls) == 1

        # Calling start again with identical settings must not reopen the camera.
        s2 = service.start(device_index=0, width=1280, height=720, fps=30)
        assert s2.running is True
        assert len(open_calls) == 1

        # Switching camera index releases the previous capture and opens the new one.
        s3 = service.start(device_index=1, width=1280, height=720, fps=30)
        assert s3.running is True
        assert s3.device_index == 1
        assert len(open_calls) == 2
        assert created_caps[0].released is True
    finally:
        service.stop()


def test_camera_fallback_notice_on_unsupported_settings(monkeypatch) -> None:
    service = CameraService()
    monkeypatch.setattr(
        service,
        "_open_capture",
        lambda _idx: FakeVideoCapture(
            actual_width=1280, actual_height=720, reported_fps=30.0
        ),
    )

    try:
        status = service.start(device_index=0, width=1920, height=1080, fps=60)
        assert status.running is True
        assert status.width == 1280
        assert status.height == 720
        assert status.requested_width == 1920
        assert status.requested_height == 1080
        assert status.requested_fps == 60
        assert status.reported_fps == 30.0
        assert status.fallback_notice is not None
        assert "1280x720" in status.fallback_notice
        assert "30 FPS" in status.fallback_notice
    finally:
        service.stop()


def test_camera_disconnect_during_capture(monkeypatch) -> None:
    service = CameraService()
    monkeypatch.setattr(
        service,
        "_open_capture",
        lambda _idx: FakeVideoCapture(fail_after_reads=2),
    )

    status = service.start(device_index=0, width=640, height=480, fps=30)
    assert status.running is True

    # Wait briefly for capture thread to hit consecutive read failures.
    deadline = time.monotonic() + 2.0
    while time.monotonic() < deadline:
        current = service.get_status()
        if not current.running:
            break
        time.sleep(0.05)

    final_status = service.get_status()
    assert final_status.running is False
    assert final_status.available is False
    assert final_status.error is not None
    assert "Lost connection" in final_status.error


def test_latest_frame_jpeg_skips_duplicate_id(monkeypatch) -> None:
    service = CameraService()
    monkeypatch.setattr(
        service,
        "_open_capture",
        lambda _idx: FakeVideoCapture(640, 480, 30.0),
    )

    try:
        service.start(device_index=0, width=640, height=480, fps=30)
        first = service.get_latest_frame_jpeg(last_frame_id=0)
        assert first is not None
        frame_id, jpeg_bytes = first
        assert len(jpeg_bytes) > 0

        # Requesting with the same frame_id when no newer frame exists returns None.
        service._stop_event.set()
        if service._capture_thread is not None:
            service._capture_thread.join(timeout=1.0)
        current_id = service._latest_frame_id
        assert service.get_latest_frame_jpeg(last_frame_id=current_id) is None
    finally:
        service.stop()
