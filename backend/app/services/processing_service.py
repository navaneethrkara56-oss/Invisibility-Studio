"""Frame processing coordinator for HSV detection, calibration, and compositing."""

from __future__ import annotations

import logging
import queue
import shutil
import subprocess
import tempfile
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal, Optional

import cv2
import numpy as np

from app.core.media_tools import resolve_ffmpeg_path
from app.cv.background_compositor import BackgroundCompositor
from app.cv.color_detector import (
    ColorDetectionConfig,
    ColorDetector,
    HSVRange,
    get_preset_ranges,
    hsv_ranges_from_bgr,
)
from app.cv.lighting_monitor import (
    LightingBaseline,
    LightingMonitor,
    compute_lighting_baseline,
)
from app.cv.mask_processor import (
    MaskProcessor,
    MaskRefinementConfig,
    render_detection_overlay,
)
from app.services.camera_service import camera_service

logger = logging.getLogger("invisibility_studio.processing")

PreviewMode = Literal["original", "mask", "overlay", "invisibility"]
VALID_PREVIEW_MODES: tuple[str, ...] = ("original", "mask", "overlay", "invisibility")

MAX_BG_MEAN_DIFF = 18.0
MAX_BG_CHANGED_RATIO = 0.12


def validate_and_compute_background(
    frames: list[np.ndarray],
) -> tuple[np.ndarray, float]:
    """Compute temporal median background and validate scene stability."""
    if not frames:
        raise ValueError("No frames were captured for background calibration.")

    first_shape = frames[0].shape
    for frame in frames:
        if frame is None or frame.ndim != 3 or frame.shape[2] != 3:
            raise ValueError("Captured background frame is not a valid 3-channel BGR image.")
        if frame.shape != first_shape:
            raise ValueError("Camera resolution changed during background capture.")

    stack = np.stack(frames, axis=0)
    median_bg = np.median(stack, axis=0).astype(np.uint8)

    if len(frames) >= 2:
        diffs = np.abs(stack.astype(np.float32) - median_bg.astype(np.float32))
        mean_diff = float(np.mean(diffs))
        max_channel_diff = np.max(diffs, axis=3)
        changed_ratio = float(np.mean(max_channel_diff > 25.0))

        if mean_diff > MAX_BG_MEAN_DIFF or changed_ratio > MAX_BG_CHANGED_RATIO:
            raise ValueError(
                "Background capture rejected: significant movement or obstruction "
                "detected. Step completely out of frame, keep the camera stationary, "
                "and try again."
            )
    else:
        mean_diff = 0.0

    return median_bg, round(mean_diff, 2)


class ProcessingService:
    """Coordinates HSV colour detection, mask refinement, calibration, and compositing."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._detector = ColorDetector()
        self._mask_processor = MaskProcessor()
        self._compositor = BackgroundCompositor()
        self._lighting_monitor = LightingMonitor()

        self._detection_config = ColorDetectionConfig()
        self._refinement_config = MaskRefinementConfig()
        self._preview_mode: PreviewMode = "overlay"

        self._background_frame: Optional[np.ndarray] = None
        self._background_preview_jpeg: Optional[bytes] = None
        self._background_width: int = 0
        self._background_height: int = 0
        self._background_device_index: Optional[int] = None
        self._background_camera_session_id: Optional[int] = None
        self._background_stability_score: Optional[float] = None
        self._background_captured_at: Optional[str] = None
        self._calibration_error: Optional[str] = None
        self._effect_active: bool = False

        self._processing_fps: float = 0.0
        self._detection_fps: float = 0.0
        self._compositing_fps: float = 0.0
        self._cloak_detected: bool = False
        self._coverage_percent: float = 0.0
        self._interference: dict = {
            "component_count": 0,
            "raw_component_count": 0,
            "removed_component_count": 0,
            "isolated_small_count": 0,
            "disconnected_significant_count": 0,
            "coverage_percent": 0.0,
            "effective_min_area": 150,
            "interference_warning": False,
            "interference_message": None,
        }

        self._fps_window_start: float = time.monotonic()
        self._fps_window_frames: int = 0
        self._det_time_acc: float = 0.0
        self._comp_time_acc: float = 0.0
        self._comp_frames: int = 0

        self._record_temp_dir = Path(tempfile.gettempdir()) / "invisibility_studio_live_rec"
        self._record_temp_dir.mkdir(parents=True, exist_ok=True)
        self._record_state: str = "idle"  # idle | recording | recorded | error
        self._record_queue: Optional[queue.Queue[Optional[np.ndarray]]] = None
        self._record_thread: Optional[threading.Thread] = None
        self._record_file_path: Optional[Path] = None
        self._record_width: int = 0
        self._record_height: int = 0
        self._record_fps: float = 0.0
        self._record_frame_count: int = 0
        self._record_dropped_frames: int = 0
        self._record_start_time: float = 0.0
        self._record_duration: float = 0.0
        self._record_error: Optional[str] = None

    def _sync_camera_session(self) -> None:
        """Invalidate background calibration if the camera restarted, stopped, or changed."""
        if self._background_frame is None:
            return
        cam_status = camera_service.get_status()
        current_session = camera_service.session_id

        if not cam_status.running:
            if self._record_state == "recording":
                self._stop_recording_on_error_locked(
                    "Camera stopped or disconnected during recording."
                )
            self._invalidate_background_locked(
                "Camera stopped or disconnected. Recalibrate background before starting the effect."
            )
            return

        if current_session != self._background_camera_session_id:
            if self._record_state == "recording":
                self._stop_recording_on_error_locked(
                    "Camera restarted or switched during recording."
                )
            self._invalidate_background_locked(
                "Camera was restarted or switched. Please capture a new background reference."
            )
            return

        if (
            cam_status.width != self._background_width
            or cam_status.height != self._background_height
            or cam_status.device_index != self._background_device_index
        ):
            if self._record_state == "recording":
                self._stop_recording_on_error_locked(
                    "Camera device or resolution changed during recording."
                )
            self._invalidate_background_locked(
                "Camera device or resolution changed. Please capture a new background reference."
            )

    def _invalidate_background_locked(self, reason: str) -> None:
        self._background_frame = None
        self._background_preview_jpeg = None
        self._background_width = 0
        self._background_height = 0
        self._background_device_index = None
        self._background_camera_session_id = None
        self._background_stability_score = None
        self._background_captured_at = None
        self._effect_active = False
        self._calibration_error = reason
        if self._preview_mode == "invisibility":
            self._preview_mode = "original"
        logger.info("Background calibration invalidated: %s", reason)

    def get_state(self) -> dict:
        with self._lock:
            self._sync_camera_session()
            return {
                "preview_mode": self._preview_mode,
                "effect_active": self._effect_active,
                "detection": self._detection_config.to_dict(),
                "refinement": self._refinement_config.to_dict(),
                "calibration": {
                    "calibrated": self._background_frame is not None,
                    "width": self._background_width,
                    "height": self._background_height,
                    "device_index": self._background_device_index,
                    "stability_score": self._background_stability_score,
                    "captured_at": self._background_captured_at,
                    "error": self._calibration_error,
                },
                "status": {
                    "processing_fps": self._processing_fps,
                    "detection_fps": self._detection_fps,
                    "compositing_fps": self._compositing_fps,
                    "cloak_detected": self._cloak_detected,
                    "coverage_percent": self._coverage_percent,
                },
                "interference": dict(self._interference),
                "lighting": self._lighting_monitor.get_status(),
                "recording": self._get_recording_status_locked(),
            }

    def update_config(
        self,
        *,
        preset: Optional[str] = None,
        ranges: Optional[list[dict]] = None,
        sensitivity: Optional[int] = None,
        noise_removal: Optional[int] = None,
        kernel_size: Optional[int] = None,
        edge_feather: Optional[int] = None,
        min_component_area: Optional[int] = None,
        min_area_ratio_percent: Optional[float] = None,
        spatial_filtering_enabled: Optional[bool] = None,
        preview_mode: Optional[str] = None,
    ) -> dict:
        with self._lock:
            self._sync_camera_session()

            if preview_mode is not None:
                if preview_mode not in VALID_PREVIEW_MODES:
                    raise ValueError(f"Unsupported preview mode: {preview_mode}")
                if preview_mode == "invisibility" and self._background_frame is None:
                    raise ValueError(
                        "Cannot switch to Invisibility Effect without a calibrated background."
                    )
                self._preview_mode = preview_mode  # type: ignore[assignment]
                self._effect_active = preview_mode == "invisibility"

            next_preset = preset if preset is not None else self._detection_config.preset
            next_sensitivity = (
                sensitivity
                if sensitivity is not None
                else self._detection_config.sensitivity
            )

            if ranges is not None:
                next_ranges = [HSVRange(**r) for r in ranges]
            elif preset is not None and preset != self._detection_config.preset:
                next_ranges = get_preset_ranges(preset)
            else:
                next_ranges = list(self._detection_config.ranges)

            self._detection_config = ColorDetectionConfig(
                preset=next_preset,
                ranges=next_ranges,
                sensitivity=next_sensitivity,
            )

            self._refinement_config = MaskRefinementConfig(
                noise_removal=(
                    noise_removal
                    if noise_removal is not None
                    else self._refinement_config.noise_removal
                ),
                kernel_size=(
                    kernel_size
                    if kernel_size is not None
                    else self._refinement_config.kernel_size
                ),
                edge_feather=(
                    edge_feather
                    if edge_feather is not None
                    else self._refinement_config.edge_feather
                ),
                min_component_area=(
                    min_component_area
                    if min_component_area is not None
                    else self._refinement_config.min_component_area
                ),
                min_area_ratio_percent=(
                    min_area_ratio_percent
                    if min_area_ratio_percent is not None
                    else self._refinement_config.min_area_ratio_percent
                ),
                spatial_filtering_enabled=(
                    spatial_filtering_enabled
                    if spatial_filtering_enabled is not None
                    else self._refinement_config.spatial_filtering_enabled
                ),
            )

            return self.get_state()

    def set_lighting_baseline(self, baseline: Optional[LightingBaseline]) -> dict:
        with self._lock:
            self._lighting_monitor.set_baseline(baseline)
            return self.get_state()

    def capture_background(self, num_frames: int = 10, timeout_s: float = 4.0) -> dict:
        """Capture multiple frames from the active camera, validate stability, and store median."""
        with self._lock:
            self._effect_active = False
            if self._preview_mode == "invisibility":
                self._preview_mode = "original"

        cam_status = camera_service.get_status()
        if not cam_status.running:
            raise RuntimeError("Start the camera preview before capturing a background.")

        session_id = camera_service.session_id
        frames: list[np.ndarray] = []
        last_id = 0
        deadline = time.monotonic() + timeout_s

        while len(frames) < num_frames and time.monotonic() < deadline:
            if not camera_service.get_status().running:
                raise RuntimeError("Camera disconnected during background capture.")
            latest = camera_service.get_latest_frame(last_frame_id=last_id)
            if latest is not None:
                frame_id, frame_bgr = latest
                last_id = frame_id
                frames.append(frame_bgr.copy())
            else:
                time.sleep(0.02)

        if len(frames) < min(3, num_frames):
            raise RuntimeError(
                "Timed out waiting for camera frames during background capture."
            )

        median_bg, stability_score = validate_and_compute_background(frames)
        ok, buf = cv2.imencode(".jpg", median_bg, [int(cv2.IMWRITE_JPEG_QUALITY), 85])
        preview_jpeg = buf.tobytes() if ok else None

        h, w = median_bg.shape[:2]
        with self._lock:
            self._background_frame = median_bg
            self._background_preview_jpeg = preview_jpeg
            self._background_width = int(w)
            self._background_height = int(h)
            self._background_device_index = cam_status.device_index
            self._background_camera_session_id = session_id
            self._background_stability_score = stability_score
            self._background_captured_at = datetime.now(timezone.utc).isoformat()
            self._calibration_error = None
            if self._lighting_monitor.baseline is None:
                self._lighting_monitor.set_baseline(
                    compute_lighting_baseline(median_bg)
                )
            logger.info(
                "Captured clean background (%dx%d, stability=%.2f, frames=%d)",
                w,
                h,
                stability_score,
                len(frames),
            )
            return self.get_state()

    def set_background_frame_for_testing(
        self, background_bgr: np.ndarray, device_index: int = 0
    ) -> dict:
        """Store a deterministic background frame (used in unit/integration tests)."""
        if background_bgr is None or background_bgr.ndim != 3 or background_bgr.shape[2] != 3:
            raise ValueError("Background must be a 3-channel BGR image.")
        h, w = background_bgr.shape[:2]
        with self._lock:
            self._background_frame = background_bgr.copy()
            self._background_width = int(w)
            self._background_height = int(h)
            self._background_device_index = device_index
            self._background_camera_session_id = camera_service.session_id
            self._background_stability_score = 0.0
            self._background_captured_at = datetime.now(timezone.utc).isoformat()
            self._calibration_error = None
            if self._lighting_monitor.baseline is None:
                self._lighting_monitor.set_baseline(
                    compute_lighting_baseline(background_bgr)
                )
            return self.get_state()

    def get_background_preview_jpeg(self) -> Optional[bytes]:
        with self._lock:
            self._sync_camera_session()
            return self._background_preview_jpeg

    def clear_background(self, reason: Optional[str] = None) -> dict:
        with self._lock:
            self._invalidate_background_locked(
                reason or "Background calibration cleared."
            )
            self._calibration_error = reason
            return self.get_state()

    def start_effect(self) -> dict:
        with self._lock:
            self._sync_camera_session()
            if self._background_frame is None:
                raise ValueError(
                    "No background reference calibrated. Capture a clean background first."
                )
            self._effect_active = True
            self._preview_mode = "invisibility"
            self._calibration_error = None
            return self.get_state()

    def stop_effect(self) -> dict:
        with self._lock:
            self._effect_active = False
            if self._preview_mode == "invisibility":
                self._preview_mode = "original"
        if self._record_state == "recording":
            self.stop_live_recording()
        return self.get_state()

    def sample_color_at(self, x_norm: float, y_norm: float) -> dict:
        """Sample a 5x5 median BGR patch from the latest camera frame and set custom HSV."""
        latest = camera_service.get_latest_frame(last_frame_id=0)
        if latest is None:
            raise RuntimeError("No active camera frame available to sample.")

        _, frame = latest
        h, w = frame.shape[:2]
        cx = int(np.clip(round(x_norm * (w - 1)), 0, w - 1))
        cy = int(np.clip(round(y_norm * (h - 1)), 0, h - 1))

        x0, x1 = max(0, cx - 2), min(w, cx + 3)
        y0, y1 = max(0, cy - 2), min(h, cy + 3)
        patch = frame[y0:y1, x0:x1]
        median_bgr = np.median(patch.reshape(-1, 3), axis=0).astype(int)
        b, g, r = int(median_bgr[0]), int(median_bgr[1]), int(median_bgr[2])

        new_ranges = hsv_ranges_from_bgr(b=b, g=g, r=r)
        with self._lock:
            self._detection_config = ColorDetectionConfig(
                preset="custom",
                ranges=new_ranges,
                sensitivity=self._detection_config.sensitivity,
            )
            state = self.get_state()

        hex_color = f"#{r:02x}{g:02x}{b:02x}"
        return {
            "sampled_hex": hex_color,
            "sampled_bgr": [b, g, r],
            "state": state,
        }

    def set_custom_bgr(self, b: int, g: int, r: int) -> dict:
        """Initialize custom HSV ranges from an explicit BGR colour."""
        new_ranges = hsv_ranges_from_bgr(b=b, g=g, r=r)
        with self._lock:
            self._detection_config = ColorDetectionConfig(
                preset="custom",
                ranges=new_ranges,
                sensitivity=self._detection_config.sensitivity,
            )
            return self.get_state()

    def process_frame(self, frame_bgr: np.ndarray) -> tuple[np.ndarray, np.ndarray, dict]:
        """Run HSV detection, mask refinement, and optional background compositing."""
        with self._lock:
            det_cfg = self._detection_config
            ref_cfg = self._refinement_config
            mode = self._preview_mode
            bg = self._background_frame

        t_det_start = time.monotonic()
        raw_mask = self._detector.detect(frame_bgr, det_cfg)
        refined_mask, secondary_mask, interference = self._mask_processor.refine_with_analysis(
            raw_mask, ref_cfg
        )
        t_det_elapsed = time.monotonic() - t_det_start

        coverage = float(interference["coverage_percent"])
        cloak_detected = coverage >= 0.1
        self._lighting_monitor.evaluate(frame_bgr)

        comp_elapsed: Optional[float] = None
        if mode == "invisibility":
            if bg is None:
                with self._lock:
                    self._effect_active = False
                    self._preview_mode = "original"
                    self._calibration_error = "No background reference calibrated."
                output = frame_bgr
            elif bg.shape != frame_bgr.shape:
                with self._lock:
                    self._invalidate_background_locked(
                        f"Background dimensions ({bg.shape[1]}x{bg.shape[0]}) do not match "
                        f"frame ({frame_bgr.shape[1]}x{frame_bgr.shape[0]}). Recalibrate."
                    )
                output = frame_bgr
            else:
                t_comp_start = time.monotonic()
                output = self._compositor.composite(frame_bgr, refined_mask, bg)
                comp_elapsed = time.monotonic() - t_comp_start

                with self._lock:
                    if (
                        self._record_state == "recording"
                        and self._effect_active
                        and self._record_queue is not None
                    ):
                        try:
                            self._record_queue.put_nowait(output)
                        except queue.Full:
                            self._record_dropped_frames += 1
        elif mode == "original":
            output = frame_bgr
        elif mode == "mask":
            output = cv2.cvtColor(refined_mask, cv2.COLOR_GRAY2BGR)
        else:
            output = render_detection_overlay(frame_bgr, refined_mask, secondary_mask)

        self._fps_window_frames += 1
        self._det_time_acc += t_det_elapsed
        if comp_elapsed is not None:
            self._comp_time_acc += comp_elapsed
            self._comp_frames += 1

        now = time.monotonic()
        elapsed = now - self._fps_window_start
        if elapsed >= 1.0:
            measured_proc = round(self._fps_window_frames / elapsed, 1)
            measured_det = (
                round(self._fps_window_frames / self._det_time_acc, 1)
                if self._det_time_acc > 0
                else 0.0
            )
            measured_comp = (
                round(self._comp_frames / self._comp_time_acc, 1)
                if self._comp_time_acc > 0 and self._comp_frames > 0
                else 0.0
            )
            with self._lock:
                self._processing_fps = measured_proc
                self._detection_fps = measured_det
                self._compositing_fps = measured_comp
            self._fps_window_frames = 0
            self._fps_window_start = now
            self._det_time_acc = 0.0
            self._comp_time_acc = 0.0
            self._comp_frames = 0

        with self._lock:
            self._cloak_detected = cloak_detected
            self._coverage_percent = coverage
            self._interference = interference
            proc_status = {
                "processing_fps": self._processing_fps,
                "detection_fps": self._detection_fps,
                "compositing_fps": self._compositing_fps,
                "cloak_detected": self._cloak_detected,
                "coverage_percent": self._coverage_percent,
            }

        return output, refined_mask, proc_status

    @staticmethod
    def _render_overlay(frame_bgr: np.ndarray, mask: np.ndarray) -> np.ndarray:
        return render_detection_overlay(frame_bgr, mask)

    def get_latest_output_jpeg(
        self, last_frame_id: int = 0, quality: int = 80
    ) -> Optional[tuple[int, bytes]]:
        """Pull latest raw camera frame, process it, and encode output to JPEG."""
        with self._lock:
            self._sync_camera_session()
        latest = camera_service.get_latest_frame(last_frame_id)
        if latest is None:
            return None

        frame_id, frame_bgr = latest
        output_bgr, _, _ = self.process_frame(frame_bgr)

        encode_ok, buffer = cv2.imencode(
            ".jpg", output_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), quality]
        )
        if not encode_ok:
            return None
        return frame_id, buffer.tobytes()

    def reset_metrics(self) -> None:
        with self._lock:
            self._processing_fps = 0.0
            self._detection_fps = 0.0
            self._compositing_fps = 0.0
            self._cloak_detected = False
            self._coverage_percent = 0.0
            self._fps_window_start = time.monotonic()
            self._fps_window_frames = 0
            self._det_time_acc = 0.0
            self._comp_time_acc = 0.0
            self._comp_frames = 0

    def _get_recording_status_locked(self) -> dict:
        duration = (
            round(time.monotonic() - self._record_start_time, 1)
            if self._record_state == "recording"
            else round(self._record_duration, 1)
        )
        file_size = (
            self._record_file_path.stat().st_size
            if self._record_file_path is not None and self._record_file_path.exists()
            else 0
        )
        return {
            "state": self._record_state,
            "width": self._record_width,
            "height": self._record_height,
            "fps": self._record_fps,
            "frame_count": self._record_frame_count,
            "dropped_frames": self._record_dropped_frames,
            "duration_seconds": duration,
            "file_size_bytes": file_size,
            "error": self._record_error,
        }

    def _delete_record_file_locked(self) -> None:
        if self._record_file_path is not None:
            try:
                if self._record_file_path.exists():
                    self._record_file_path.unlink()
            except OSError as exc:
                logger.warning("Failed to delete temp live recording: %s", exc)
            self._record_file_path = None

    def _stop_recording_on_error_locked(self, reason: str) -> None:
        if self._record_queue is not None:
            try:
                self._record_queue.put_nowait(None)
            except queue.Full:
                pass
        self._record_error = reason
        self._record_state = "error"

    def start_live_recording(self) -> dict:
        """Start recording processed invisibility output using a bounded queue."""
        with self._lock:
            self._sync_camera_session()
            if self._record_state == "recording":
                return self._get_recording_status_locked()

            cam = camera_service.get_status()
            if not cam.running:
                raise RuntimeError("Start the camera preview before recording.")
            if self._background_frame is None:
                raise ValueError(
                    "Capture a clean background reference before recording."
                )
            if not self._effect_active:
                raise ValueError(
                    "Start the invisibility effect before recording."
                )

            if self._preview_mode != "invisibility":
                self._preview_mode = "invisibility"

            self._delete_record_file_locked()

            # Use actual achievable capture/processing FPS rather than optimistic driver FPS.
            achievable_fps = (
                cam.capture_fps
                if cam.capture_fps >= 5.0
                else (
                    self._processing_fps
                    if self._processing_fps >= 5.0
                    else (
                        cam.reported_fps
                        if 5.0 <= cam.reported_fps <= 30.0
                        else 15.0
                    )
                )
            )
            target_fps = float(max(5.0, min(60.0, round(achievable_fps, 1))))

            out_path = self._record_temp_dir / f"live_invis_{uuid.uuid4().hex[:10]}.mp4"
            rec_queue: queue.Queue[Optional[np.ndarray]] = queue.Queue(maxsize=12)

            self._record_queue = rec_queue
            self._record_file_path = out_path
            self._record_width = int(cam.width)
            self._record_height = int(cam.height)
            self._record_fps = target_fps
            self._record_frame_count = 0
            self._record_dropped_frames = 0
            self._record_start_time = time.monotonic()
            self._record_duration = 0.0
            self._record_error = None
            self._record_state = "recording"

            thread = threading.Thread(
                target=self._encode_recording_worker,
                args=(rec_queue, out_path, self._record_width, self._record_height, target_fps),
                name="live-recording-encoder",
                daemon=True,
            )
            self._record_thread = thread
            thread.start()
            logger.info(
                "Started live processed recording (%dx%d @ %.1f FPS) -> %s",
                self._record_width,
                self._record_height,
                target_fps,
                out_path.name,
            )
            return self._get_recording_status_locked()

    def _encode_recording_worker(
        self,
        rec_queue: queue.Queue[Optional[np.ndarray]],
        out_path: Path,
        width: int,
        height: int,
        fps: float,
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
                    raise RuntimeError("Unable to initialize OpenCV VideoWriter.")

            while True:
                frame = rec_queue.get()
                if frame is None:
                    break

                if frame.shape[1] != width or frame.shape[0] != height:
                    continue

                if proc is not None and proc.stdin is not None:
                    proc.stdin.write(frame.tobytes())
                elif writer is not None:
                    writer.write(frame)

                with self._lock:
                    self._record_frame_count += 1
        except Exception as exc:
            logger.error("Live recording encoder error: %s", exc)
            with self._lock:
                self._record_error = f"Encoder error: {exc}"
                self._record_state = "error"
        finally:
            if proc is not None:
                try:
                    if proc.stdin is not None:
                        proc.stdin.close()
                except Exception:
                    pass
                ret = proc.wait(timeout=15)
                if ret != 0 and self._record_state != "error":
                    with self._lock:
                        self._record_error = f"FFmpeg exited with status {ret}."
                        self._record_state = "error"
            if writer is not None:
                writer.release()

            with self._lock:
                self._record_duration = max(
                    0.0, time.monotonic() - self._record_start_time
                )
                if self._record_state == "recording":
                    if self._record_frame_count > 0 and out_path.exists():
                        self._record_state = "recorded"
                    else:
                        self._record_state = "error"
                        if not self._record_error:
                            self._record_error = "No processed frames were recorded."

    def stop_live_recording(self) -> dict:
        """Stop live recording and finalize the MP4 without stopping camera or effect."""
        thread_to_join: Optional[threading.Thread] = None
        with self._lock:
            if self._record_queue is not None:
                try:
                    self._record_queue.put(None, timeout=1.0)
                except queue.Full:
                    pass
            thread_to_join = self._record_thread
            self._record_thread = None

        if thread_to_join is not None and thread_to_join.is_alive():
            thread_to_join.join(timeout=15.0)

        with self._lock:
            self._record_queue = None
            return self._get_recording_status_locked()

    def discard_live_recording(self) -> dict:
        self.stop_live_recording()
        with self._lock:
            self._delete_record_file_locked()
            self._record_state = "idle"
            self._record_width = 0
            self._record_height = 0
            self._record_fps = 0.0
            self._record_frame_count = 0
            self._record_dropped_frames = 0
            self._record_duration = 0.0
            self._record_error = None
            return self._get_recording_status_locked()

    def get_live_recording_path(self) -> Path:
        with self._lock:
            if (
                self._record_state != "recorded"
                or self._record_file_path is None
                or not self._record_file_path.exists()
            ):
                raise FileNotFoundError("No completed live recording available.")
            return self._record_file_path

    def export_live_recording(self, output_path: str) -> dict:
        src = self.get_live_recording_path()
        out = Path(output_path)
        out.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, out)
        return {
            "output_path": str(out),
            "file_size_bytes": out.stat().st_size,
        }

    def cleanup(self) -> None:
        self.discard_live_recording()
        try:
            for p in self._record_temp_dir.glob("*"):
                if p.is_file():
                    p.unlink(missing_ok=True)
        except OSError:
            pass


processing_service = ProcessingService()
