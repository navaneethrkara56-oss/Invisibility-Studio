"""Shared webcam still-capture and foreground-recording service.

Reuses CameraService as the sole owner of cv2.VideoCapture. Never opens a
second VideoCapture instance.
"""

from __future__ import annotations

import logging
import shutil
import subprocess
import tempfile
import threading
import time
import uuid
from pathlib import Path
from typing import Optional

import cv2
import numpy as np

from app.core.media_tools import resolve_ffmpeg_path
from app.services.camera_service import (
    DEFAULT_FPS,
    DEFAULT_HEIGHT,
    DEFAULT_WIDTH,
    camera_service,
)

logger = logging.getLogger("invisibility_studio.capture")

MAX_STORED_SNAPSHOTS = 5


class CaptureService:
    """Shared webcam capture coordinator for Photo Studio and Video Studio."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._snapshots: dict[str, np.ndarray] = {}
        self._snapshot_order: list[str] = []

        self._temp_dir = Path(tempfile.gettempdir()) / "invisibility_studio_captures"
        self._temp_dir.mkdir(parents=True, exist_ok=True)

        self._recording_state: str = "idle"  # idle | recording | recorded | error
        self._record_stop_event = threading.Event()
        self._record_thread: Optional[threading.Thread] = None
        self._record_file_path: Optional[Path] = None
        self._record_width: int = 0
        self._record_height: int = 0
        self._record_fps: float = 0.0
        self._record_frame_count: int = 0
        self._record_start_time: float = 0.0
        self._record_duration: float = 0.0
        self._record_error: Optional[str] = None

    def get_status(self) -> dict:
        with self._lock:
            cam = camera_service.get_status()
            duration = (
                round(time.monotonic() - self._record_start_time, 1)
                if self._recording_state == "recording"
                else round(self._record_duration, 1)
            )
            return {
                "camera": cam.to_dict(),
                "recording": {
                    "state": self._recording_state,
                    "file_path": str(self._record_file_path)
                    if self._record_file_path and self._record_file_path.exists()
                    else None,
                    "width": self._record_width,
                    "height": self._record_height,
                    "fps": self._record_fps,
                    "frame_count": self._record_frame_count,
                    "duration_seconds": duration,
                    "error": self._record_error,
                },
            }

    def claim_camera(
        self,
        owner: str,
        device_index: int = 0,
        width: int = DEFAULT_WIDTH,
        height: int = DEFAULT_HEIGHT,
        fps: int = DEFAULT_FPS,
        force: bool = False,
    ) -> dict:
        """Claim camera ownership for a studio, detecting conflicts with other studios."""
        status = camera_service.get_status()
        if (
            status.running
            and status.owner is not None
            and status.owner != owner
            and not force
        ):
            raise PermissionError(
                f"Camera is currently active in {status.owner.title()} Studio. "
                f"Switch camera ownership to {owner.title()} Studio?"
            )

        updated = camera_service.start(
            device_index=device_index,
            width=width,
            height=height,
            fps=fps,
            owner=owner,
        )
        return updated.to_dict()

    def release_camera(self, owner: str) -> dict:
        status = camera_service.get_status()
        if status.running and status.owner == owner:
            return camera_service.stop().to_dict()
        return status.to_dict()

    def capture_still(self) -> dict:
        """Capture a single BGR frame from the active CameraService."""
        status = camera_service.get_status()
        if not status.running:
            raise RuntimeError("Camera is not running. Start camera preview first.")

        latest = camera_service.get_latest_frame(last_frame_id=0)
        if latest is None:
            raise RuntimeError("No camera frame available yet. Try again in a moment.")

        _, frame = latest
        snapshot = frame.copy()
        snapshot_id = uuid.uuid4().hex[:12]

        with self._lock:
            self._snapshots[snapshot_id] = snapshot
            self._snapshot_order.append(snapshot_id)
            while len(self._snapshot_order) > MAX_STORED_SNAPSHOTS:
                oldest = self._snapshot_order.pop(0)
                self._snapshots.pop(oldest, None)

        h, w = snapshot.shape[:2]
        return {
            "snapshot_id": snapshot_id,
            "width": int(w),
            "height": int(h),
        }

    def get_snapshot_bgr(self, snapshot_id: str) -> np.ndarray:
        with self._lock:
            frame = self._snapshots.get(snapshot_id)
            if frame is None:
                raise FileNotFoundError(f"Captured snapshot '{snapshot_id}' not found.")
            return frame.copy()

    def get_snapshot_jpeg(self, snapshot_id: str, quality: int = 88) -> bytes:
        frame = self.get_snapshot_bgr(snapshot_id)
        ok, buf = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
        if not ok:
            raise RuntimeError("Failed to encode snapshot preview.")
        return buf.tobytes()

    def discard_snapshot(self, snapshot_id: str) -> None:
        with self._lock:
            self._snapshots.pop(snapshot_id, None)
            if snapshot_id in self._snapshot_order:
                self._snapshot_order.remove(snapshot_id)

    def start_recording(self) -> dict:
        """Start recording foreground-only webcam frames to a temporary MP4 file."""
        with self._lock:
            if self._recording_state == "recording":
                return self.get_status()["recording"]

            cam = camera_service.get_status()
            if not cam.running or cam.width <= 0 or cam.height <= 0:
                raise RuntimeError("Camera is not running. Start camera preview first.")

            self._delete_temp_file_locked()

            target_fps = (
                cam.capture_fps
                if cam.capture_fps >= 5.0
                else (cam.reported_fps if cam.reported_fps >= 5.0 else float(cam.requested_fps or 15))
            )
            target_fps = float(max(5.0, min(60.0, round(target_fps, 1))))

            out_path = self._temp_dir / f"webcam_{uuid.uuid4().hex[:10]}.mp4"
            self._record_file_path = out_path
            self._record_width = int(cam.width)
            self._record_height = int(cam.height)
            self._record_fps = target_fps
            self._record_frame_count = 0
            self._record_start_time = time.monotonic()
            self._record_duration = 0.0
            self._record_error = None
            self._recording_state = "recording"
            self._record_stop_event.clear()

            thread = threading.Thread(
                target=self._record_loop,
                args=(out_path, self._record_width, self._record_height, target_fps),
                name="capture-record-loop",
                daemon=True,
            )
            self._record_thread = thread
            thread.start()
            logger.info(
                "Started webcam foreground recording (%dx%d @ %.1f FPS) -> %s",
                self._record_width,
                self._record_height,
                target_fps,
                out_path.name,
            )
            return self.get_status()["recording"]

    def _record_loop(
        self, out_path: Path, width: int, height: int, fps: float
    ) -> None:
        ffmpeg_exe = resolve_ffmpeg_path()
        proc: Optional[subprocess.Popen] = None
        writer: Optional[cv2.VideoWriter] = None

        try:
            if ffmpeg_exe:
                cmd = [
                    ffmpeg_exe,
                    "-y",
                    "-f",
                    "rawvideo",
                    "-vcodec",
                    "rawvideo",
                    "-pix_fmt",
                    "bgr24",
                    "-s",
                    f"{width}x{height}",
                    "-r",
                    str(fps),
                    "-i",
                    "-",
                    "-an",
                    "-c:v",
                    "libx264",
                    "-preset",
                    "ultrafast",
                    "-pix_fmt",
                    "yuv420p",
                    "-movflags",
                    "+faststart",
                    str(out_path),
                ]
                proc = subprocess.Popen(
                    cmd,
                    stdin=subprocess.PIPE,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
            else:
                fourcc = cv2.VideoWriter_fourcc(*"mp4v")
                writer = cv2.VideoWriter(str(out_path), fourcc, fps, (width, height))
                if not writer.isOpened():
                    raise RuntimeError("Failed to initialize OpenCV VideoWriter.")

            last_id = 0
            while not self._record_stop_event.is_set():
                if not camera_service.get_status().running:
                    with self._lock:
                        self._record_error = "Camera disconnected during recording."
                        self._recording_state = "error"
                    break

                latest = camera_service.get_latest_frame(last_frame_id=last_id)
                if latest is None:
                    time.sleep(0.01)
                    continue

                frame_id, frame = latest
                last_id = frame_id
                if frame.shape[1] != width or frame.shape[0] != height:
                    continue

                if proc is not None and proc.stdin is not None:
                    proc.stdin.write(frame.tobytes())
                elif writer is not None:
                    writer.write(frame)

                with self._lock:
                    self._record_frame_count += 1
        except Exception as exc:
            logger.error("Webcam recording failed: %s", exc)
            with self._lock:
                self._record_error = str(exc)
                self._recording_state = "error"
        finally:
            if proc is not None:
                try:
                    if proc.stdin is not None:
                        proc.stdin.close()
                except Exception:
                    pass
                proc.wait(timeout=10)
            if writer is not None:
                writer.release()

            with self._lock:
                self._record_duration = max(
                    0.0, time.monotonic() - self._record_start_time
                )
                if self._recording_state == "recording":
                    if self._record_frame_count > 0 and out_path.exists():
                        self._recording_state = "recorded"
                    else:
                        self._recording_state = "error"
                        self._record_error = "No frames were recorded."

    def stop_recording(self) -> dict:
        thread_to_join: Optional[threading.Thread] = None
        with self._lock:
            self._record_stop_event.set()
            thread_to_join = self._record_thread
            self._record_thread = None

        if thread_to_join is not None and thread_to_join.is_alive():
            thread_to_join.join(timeout=15.0)

        return self.get_status()["recording"]

    def _delete_temp_file_locked(self) -> None:
        if self._record_file_path is not None:
            try:
                if self._record_file_path.exists():
                    self._record_file_path.unlink()
            except OSError as exc:
                logger.warning("Failed to delete temp recording: %s", exc)
            self._record_file_path = None

    def discard_recording(self) -> dict:
        self.stop_recording()
        with self._lock:
            self._delete_temp_file_locked()
            self._recording_state = "idle"
            self._record_width = 0
            self._record_height = 0
            self._record_fps = 0.0
            self._record_frame_count = 0
            self._record_duration = 0.0
            self._record_error = None
            return self.get_status()["recording"]

    def get_recorded_file_path(self) -> Path:
        with self._lock:
            if (
                self._recording_state != "recorded"
                or self._record_file_path is None
                or not self._record_file_path.exists()
            ):
                raise FileNotFoundError("No recorded clip available.")
            return self._record_file_path

    def cleanup_all(self) -> None:
        """Release all temporary snapshots and recorded clips on shutdown."""
        self.discard_recording()
        with self._lock:
            self._snapshots.clear()
            self._snapshot_order.clear()
            try:
                for p in self._temp_dir.glob("*"):
                    if p.is_file():
                        p.unlink(missing_ok=True)
            except OSError:
                pass


capture_service = CaptureService()
