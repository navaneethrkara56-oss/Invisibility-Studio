"""OpenCV webcam capture service for Invisibility Studio.

Python is the sole component permitted to open and read from the webcam.
Uses a dedicated background capture thread that always retains only the
latest frame (no unbounded queue), measures actual capture FPS, and handles
camera disconnection and setting fallbacks cleanly.
"""

from __future__ import annotations

import logging
import platform
import threading
import time
from dataclasses import asdict, dataclass
from typing import Optional

import cv2
import numpy as np

logger = logging.getLogger("invisibility_studio.camera")

DEFAULT_WIDTH = 1280
DEFAULT_HEIGHT = 720
DEFAULT_FPS = 30
MAX_CONSECUTIVE_READ_FAILURES = 5


@dataclass
class CameraDevice:
    index: int
    name: str
    backend: str


@dataclass
class CameraStatus:
    available: bool
    running: bool
    device_index: Optional[int]
    owner: Optional[str]
    width: int
    height: int
    requested_width: int
    requested_height: int
    requested_fps: int
    reported_fps: float
    capture_fps: float
    fps: float
    fallback_notice: Optional[str]
    error: Optional[str]

    def to_dict(self) -> dict:
        return asdict(self)


def _preferred_capture_backend() -> int:
    if platform.system() == "Windows":
        return cv2.CAP_DSHOW
    return cv2.CAP_ANY


class CameraService:
    """Thread-safe singleton wrapper around OpenCV VideoCapture."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._frame_lock = threading.Lock()
        self._capture: Optional[cv2.VideoCapture] = None
        self._capture_thread: Optional[threading.Thread] = None
        self._stop_event = threading.Event()

        self._device_index: Optional[int] = None
        self._owner: Optional[str] = None
        self._running: bool = False
        self._available: bool = False
        self._session_id: int = 0

        self._width: int = 0
        self._height: int = 0
        self._requested_width: int = DEFAULT_WIDTH
        self._requested_height: int = DEFAULT_HEIGHT
        self._requested_fps: int = DEFAULT_FPS
        self._reported_fps: float = 0.0
        self._capture_fps: float = 0.0
        self._fallback_notice: Optional[str] = None
        self._error: Optional[str] = None

        self._latest_frame: Optional[np.ndarray] = None
        self._latest_frame_id: int = 0
        self._cached_jpeg_id: int = 0
        self._cached_jpeg_bytes: Optional[bytes] = None

    def _open_capture(self, index: int) -> cv2.VideoCapture:
        backend = _preferred_capture_backend()
        cap = cv2.VideoCapture(index, backend)
        if not cap.isOpened() and backend != cv2.CAP_ANY:
            cap.release()
            cap = cv2.VideoCapture(index, cv2.CAP_ANY)
        return cap

    def _build_fallback_notice(
        self,
        req_w: int,
        req_h: int,
        req_fps: int,
        actual_w: int,
        actual_h: int,
        reported_fps: float,
    ) -> Optional[str]:
        notices: list[str] = []
        if actual_w != req_w or actual_h != req_h:
            notices.append(
                f"Requested {req_w}x{req_h}, camera provided {actual_w}x{actual_h}."
            )
        if reported_fps > 0 and abs(reported_fps - req_fps) >= 3:
            notices.append(
                f"Requested {req_fps} FPS, camera driver reported {reported_fps:.0f} FPS."
            )
        return " ".join(notices) if notices else None

    def list_devices(self, max_indices: int = 5) -> list[CameraDevice]:
        """Probe local camera indices safely without disrupting an active stream."""
        devices: list[CameraDevice] = []
        with self._lock:
            for idx in range(max_indices):
                if (
                    self._running
                    and self._device_index == idx
                    and self._capture is not None
                ):
                    backend_name = (
                        self._capture.getBackendName()
                        if hasattr(self._capture, "getBackendName")
                        else "OpenCV"
                    )
                    devices.append(
                        CameraDevice(
                            index=idx,
                            name=f"Camera {idx}",
                            backend=backend_name,
                        )
                    )
                    continue

                cap = self._open_capture(idx)
                try:
                    if cap.isOpened():
                        ok, _ = cap.read()
                        if ok:
                            backend_name = (
                                cap.getBackendName()
                                if hasattr(cap, "getBackendName")
                                else "OpenCV"
                            )
                            devices.append(
                                CameraDevice(
                                    index=idx,
                                    name=f"Camera {idx}",
                                    backend=backend_name,
                                )
                            )
                finally:
                    cap.release()

            self._available = len(devices) > 0 or self._running
            if self._available:
                if not self._running:
                    self._error = None
            elif not self._running:
                self._error = "No webcam detected on this system."
        return devices

    def start(
        self,
        device_index: int = 0,
        width: int = DEFAULT_WIDTH,
        height: int = DEFAULT_HEIGHT,
        fps: int = DEFAULT_FPS,
        owner: str = "live",
    ) -> CameraStatus:
        """Open the requested webcam with target settings and start capture thread."""
        with self._lock:
            if (
                self._running
                and self._device_index == device_index
                and self._requested_width == width
                and self._requested_height == height
                and self._requested_fps == fps
                and self._capture is not None
            ):
                self._owner = owner
                return self.get_status()

            self.stop()

            self._requested_width = width
            self._requested_height = height
            self._requested_fps = fps
            self._fallback_notice = None

            logger.info(
                "Starting camera %d (requested %dx%d @ %d FPS)",
                device_index,
                width,
                height,
                fps,
            )

            cap = self._open_capture(device_index)
            if not cap.isOpened():
                cap.release()
                self._available = False
                self._running = False
                self._device_index = None
                self._owner = None
                self._error = (
                    f"Unable to open camera at index {device_index}. "
                    "Ensure a webcam is connected and not in use by another application."
                )
                logger.warning(self._error)
                return self.get_status()

            cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
            cap.set(cv2.CAP_PROP_FRAME_WIDTH, width)
            cap.set(cv2.CAP_PROP_FRAME_HEIGHT, height)
            cap.set(cv2.CAP_PROP_FPS, fps)

            ok, frame = cap.read()
            if not ok or frame is None:
                cap.release()
                self._available = False
                self._running = False
                self._device_index = None
                self._owner = None
                self._error = (
                    f"Camera at index {device_index} opened but failed to deliver a frame. "
                    "It may be busy or disconnected."
                )
                logger.warning(self._error)
                return self.get_status()

            actual_height, actual_width = frame.shape[:2]
            reported_fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
            fallback_notice = self._build_fallback_notice(
                width, height, fps, int(actual_width), int(actual_height), reported_fps
            )

            with self._frame_lock:
                self._latest_frame = frame
                self._latest_frame_id += 1
                self._cached_jpeg_id = 0
                self._cached_jpeg_bytes = None

            self._capture = cap
            self._device_index = device_index
            self._owner = owner
            self._running = True
            self._available = True
            self._session_id += 1
            self._width = int(actual_width)
            self._height = int(actual_height)
            self._reported_fps = round(reported_fps, 1)
            self._capture_fps = 0.0
            self._fallback_notice = fallback_notice
            self._error = None

            self._stop_event.clear()
            thread = threading.Thread(
                target=self._capture_loop,
                name=f"camera-capture-{device_index}",
                daemon=True,
            )
            self._capture_thread = thread
            thread.start()

            logger.info(
                "Camera %d started (actual %dx%d, driver reported %.1f FPS)%s",
                device_index,
                self._width,
                self._height,
                self._reported_fps,
                f" | Fallback: {fallback_notice}" if fallback_notice else "",
            )
            return self.get_status()

    def _capture_loop(self) -> None:
        """Continuously grab the latest frame on a dedicated thread."""
        consecutive_failures = 0
        window_start = time.monotonic()
        window_frames = 0

        while not self._stop_event.is_set():
            cap = self._capture
            if cap is None:
                break

            ok, frame = cap.read()
            if not ok or frame is None:
                consecutive_failures += 1
                if consecutive_failures >= MAX_CONSECUTIVE_READ_FAILURES:
                    logger.error(
                        "Camera %s stopped delivering frames (disconnected or busy).",
                        self._device_index,
                    )
                    self._handle_unexpected_disconnect()
                    break
                time.sleep(0.03)
                continue

            consecutive_failures = 0
            window_frames += 1
            now = time.monotonic()
            elapsed = now - window_start
            if elapsed >= 1.0:
                measured_fps = round(window_frames / elapsed, 1)
                with self._lock:
                    self._capture_fps = measured_fps
                window_start = now
                window_frames = 0

            with self._frame_lock:
                self._latest_frame = frame
                self._latest_frame_id += 1

        logger.debug("Capture loop exited")

    def _handle_unexpected_disconnect(self) -> None:
        with self._lock:
            if self._capture is not None:
                try:
                    self._capture.release()
                except Exception:
                    pass
                self._capture = None
            self._running = False
            self._available = False
            self._capture_fps = 0.0
            self._session_id += 1
            self._error = (
                f"Lost connection to camera {self._device_index}. "
                "Reconnect the camera and click Refresh."
            )
            self._device_index = None
            self._owner = None

    def stop(self) -> CameraStatus:
        """Stop the capture thread and release the active webcam cleanly."""
        thread_to_join: Optional[threading.Thread] = None
        with self._lock:
            self._stop_event.set()
            if (
                self._capture_thread is not None
                and self._capture_thread is not threading.current_thread()
            ):
                thread_to_join = self._capture_thread
            self._capture_thread = None

        if thread_to_join is not None and thread_to_join.is_alive():
            thread_to_join.join(timeout=2.0)

        with self._lock:
            if self._capture is not None:
                try:
                    self._capture.release()
                except Exception as exc:  # pragma: no cover - defensive cleanup
                    logger.warning("Error releasing camera: %s", exc)
                self._capture = None
            if self._running:
                logger.info("Camera %s stopped", self._device_index)
                self._session_id += 1
            self._running = False
            self._device_index = None
            self._owner = None
            self._width = 0
            self._height = 0
            self._reported_fps = 0.0
            self._capture_fps = 0.0
            self._fallback_notice = None

        with self._frame_lock:
            self._latest_frame = None
            self._cached_jpeg_bytes = None

        return self.get_status()

    @property
    def session_id(self) -> int:
        with self._lock:
            return self._session_id

    def get_latest_frame(
        self, last_frame_id: int = 0
    ) -> Optional[tuple[int, np.ndarray]]:
        """Return (frame_id, bgr_frame) without copying if a newer frame is available."""
        with self._frame_lock:
            if self._latest_frame is None or self._latest_frame_id <= last_frame_id:
                return None
            return self._latest_frame_id, self._latest_frame

    def get_latest_frame_jpeg(
        self, last_frame_id: int = 0, quality: int = 80
    ) -> Optional[tuple[int, bytes]]:
        """Return (frame_id, jpeg_bytes) only if a newer frame is available."""
        with self._frame_lock:
            if self._latest_frame is None or self._latest_frame_id <= last_frame_id:
                return None

            if (
                self._cached_jpeg_id == self._latest_frame_id
                and self._cached_jpeg_bytes is not None
            ):
                return self._cached_jpeg_id, self._cached_jpeg_bytes

            frame = self._latest_frame
            frame_id = self._latest_frame_id

        encode_ok, buffer = cv2.imencode(
            ".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), quality]
        )
        if not encode_ok:
            return None

        jpeg_bytes = buffer.tobytes()
        with self._frame_lock:
            if self._latest_frame_id == frame_id:
                self._cached_jpeg_id = frame_id
                self._cached_jpeg_bytes = jpeg_bytes
        return frame_id, jpeg_bytes

    def read_frame_jpeg(self, quality: int = 80) -> Optional[bytes]:
        """Compatibility helper returning the latest JPEG frame bytes if running."""
        if not self._running:
            return None
        result = self.get_latest_frame_jpeg(last_frame_id=0, quality=quality)
        return result[1] if result is not None else None

    def get_status(self) -> CameraStatus:
        """Return a snapshot of the current camera state."""
        with self._lock:
            return CameraStatus(
                available=self._available,
                running=self._running,
                device_index=self._device_index,
                owner=self._owner,
                width=self._width,
                height=self._height,
                requested_width=self._requested_width,
                requested_height=self._requested_height,
                requested_fps=self._requested_fps,
                reported_fps=self._reported_fps,
                capture_fps=self._capture_fps,
                fps=self._capture_fps,
                fallback_notice=self._fallback_notice,
                error=self._error,
            )


camera_service = CameraService()
