"""Video Studio service for incremental frame processing and FFmpeg MP4 export.

Reuses ColorDetector, MaskProcessor, BackgroundCompositor, and
render_detection_overlay so Live, Photo, and Video Studio share one CV engine.
"""

from __future__ import annotations

import json
import logging
import shutil
import subprocess
import tempfile
import threading
import uuid
from collections import OrderedDict
from pathlib import Path
from typing import Literal, Optional

import cv2
import numpy as np

from app.core.media_tools import resolve_ffmpeg_path, resolve_ffprobe_path
from app.cv.background_compositor import BackgroundCompositor
from app.cv.color_detector import (
    ColorDetectionConfig,
    ColorDetector,
    HSVRange,
    get_preset_ranges,
    hsv_ranges_from_bgr,
)
from app.cv.lighting_monitor import LightingBaseline, LightingMonitor
from app.cv.mask_processor import (
    MaskProcessor,
    MaskRefinementConfig,
    render_detection_overlay,
)
from app.services.photo_service import _encode_preview_jpeg, _load_bgr_image

logger = logging.getLogger("invisibility_studio.video")

SUPPORTED_VIDEO_EXTENSIONS: frozenset[str] = frozenset(
    {".mp4", ".mov", ".avi", ".mkv", ".webm"}
)
VideoPreviewMode = Literal["original", "mask", "overlay", "invisibility"]
VALID_PREVIEW_MODES: tuple[str, ...] = ("original", "mask", "overlay", "invisibility")
MAX_FRAME_CACHE_ITEMS = 24


def _parse_rate(rate_str: str) -> float:
    if not rate_str or rate_str == "0/0":
        return 0.0
    if "/" in rate_str:
        num, den = rate_str.split("/", 1)
        try:
            d = float(den)
            return float(num) / d if d > 0 else 0.0
        except ValueError:
            return 0.0
    try:
        return float(rate_str)
    except ValueError:
        return 0.0


def probe_video_metadata(file_path: Path) -> dict:
    """Extract resolution, FPS, duration, frame count, and audio presence."""
    if not file_path.exists() or not file_path.is_file():
        raise FileNotFoundError(f"Video file not found: {file_path}")
    if file_path.suffix.lower() not in SUPPORTED_VIDEO_EXTENSIONS:
        raise ValueError(
            f"Unsupported video format '{file_path.suffix}'. "
            "Supported formats: MP4, MOV, AVI, MKV, WebM."
        )

    file_size = file_path.stat().st_size
    width = 0
    height = 0
    fps = 0.0
    duration = 0.0
    frame_count = 0
    has_audio = False

    ffprobe_exe = resolve_ffprobe_path()
    if ffprobe_exe:
        try:
            proc = subprocess.run(
                [
                    ffprobe_exe,
                    "-v",
                    "quiet",
                    "-print_format",
                    "json",
                    "-show_format",
                    "-show_streams",
                    str(file_path),
                ],
                capture_output=True,
                text=True,
                timeout=10,
                check=False,
            )
            if proc.returncode == 0 and proc.stdout:
                data = json.loads(proc.stdout)
                streams = data.get("streams", [])
                fmt = data.get("format", {})
                for stream in streams:
                    if stream.get("codec_type") == "video" and width == 0:
                        width = int(stream.get("width") or 0)
                        height = int(stream.get("height") or 0)
                        fps = _parse_rate(stream.get("r_frame_rate", "")) or _parse_rate(
                            stream.get("avg_frame_rate", "")
                        )
                        if stream.get("nb_frames"):
                            try:
                                frame_count = int(stream["nb_frames"])
                            except ValueError:
                                pass
                    elif stream.get("codec_type") == "audio":
                        has_audio = True
                if fmt.get("duration"):
                    try:
                        duration = float(fmt["duration"])
                    except ValueError:
                        pass
        except Exception as exc:
            logger.debug("ffprobe failed for %s: %s", file_path.name, exc)

    cap = cv2.VideoCapture(str(file_path))
    try:
        if not cap.isOpened():
            raise ValueError(f"Unable to open video file: {file_path.name}")
        ok, first_frame = cap.read()
        if not ok or first_frame is None:
            raise ValueError(f"Video file contains no readable frames: {file_path.name}")
        if width <= 0 or height <= 0:
            height, width = first_frame.shape[:2]
        if fps <= 0:
            fps = float(cap.get(cv2.CAP_PROP_FPS) or 30.0)
        if frame_count <= 0:
            frame_count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        if frame_count <= 0:
            # Count frames if container metadata omitted nb_frames.
            count = 1
            while True:
                ok_next, _ = cap.read()
                if not ok_next:
                    break
                count += 1
            frame_count = count
        if duration <= 0 and fps > 0 and frame_count > 0:
            duration = frame_count / fps
    finally:
        cap.release()

    return {
        "width": int(width),
        "height": int(height),
        "fps": round(float(fps), 2),
        "duration_seconds": round(float(duration), 2),
        "frame_count": int(frame_count),
        "has_audio": bool(has_audio),
        "file_size_bytes": int(file_size),
    }


class VideoService:
    """Stateful Video Studio manager for incremental preview and FFmpeg export."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._preview_cap_lock = threading.Lock()
        self._detector = ColorDetector()
        self._mask_processor = MaskProcessor()
        self._compositor = BackgroundCompositor()
        self._lighting_monitor = LightingMonitor()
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

        self._temp_dir = Path(tempfile.gettempdir()) / "invisibility_studio_video"
        self._temp_dir.mkdir(parents=True, exist_ok=True)

        self._video_path: Optional[Path] = None
        self._video_is_temp: bool = False
        self._video_source_type: Optional[str] = None
        self._video_meta: Optional[dict] = None
        self._video_version: int = 0

        self._preview_cap: Optional[cv2.VideoCapture] = None
        self._preview_cap_next_idx: int = 0

        self._bg_path: Optional[Path] = None
        self._bg_bgr: Optional[np.ndarray] = None
        self._bg_version: int = 0

        self._detection_config = ColorDetectionConfig()
        self._refinement_config = MaskRefinementConfig()
        self._preview_mode: VideoPreviewMode = "invisibility"

        self._frame_cache: OrderedDict[tuple, bytes] = OrderedDict()

        self._export_thread: Optional[threading.Thread] = None
        self._export_cancel_event = threading.Event()
        self._export_status: dict = {
            "status": "idle",  # idle | exporting | completed | cancelled | error
            "current_frame": 0,
            "total_frames": 0,
            "percent": 0.0,
            "output_path": None,
            "error": None,
        }

    def _config_signature(self) -> tuple:
        ranges_key = tuple(
            (r.h_min, r.h_max, r.s_min, r.s_max, r.v_min, r.v_max)
            for r in self._detection_config.ranges
        )
        return (
            self._video_version,
            self._bg_version,
            self._detection_config.preset,
            ranges_key,
            self._detection_config.sensitivity,
            self._refinement_config.noise_removal,
            self._refinement_config.kernel_size,
            self._refinement_config.edge_feather,
            self._refinement_config.min_component_area,
            self._refinement_config.min_area_ratio_percent,
            self._refinement_config.spatial_filtering_enabled,
        )

    def _close_preview_cap(self) -> None:
        with self._preview_cap_lock:
            if self._preview_cap is not None:
                try:
                    self._preview_cap.release()
                except Exception:
                    pass
                self._preview_cap = None
            self._preview_cap_next_idx = 0

    def _delete_temp_video_locked(self) -> None:
        if self._video_is_temp and self._video_path is not None:
            try:
                if self._video_path.exists():
                    self._video_path.unlink()
            except OSError as exc:
                logger.warning("Failed to remove temp video: %s", exc)
        self._video_is_temp = False

    def _dimensions_info_locked(self) -> tuple[bool, Optional[str]]:
        if self._video_meta is None or self._bg_bgr is None:
            return False, None
        vw, vh = self._video_meta["width"], self._video_meta["height"]
        bh, bw = self._bg_bgr.shape[:2]
        if (vw, vh) != (bw, bh):
            return (
                False,
                f"Dimension mismatch: foreground video is {vw}x{vh}, but clean "
                f"background is {bw}x{bh}. Both must have identical dimensions.",
            )
        return True, None

    def get_state(self) -> dict:
        with self._lock:
            dims_match, mismatch_error = self._dimensions_info_locked()
            video_info = None
            if self._video_meta is not None and self._video_path is not None:
                video_info = {
                    "loaded": True,
                    "path": str(self._video_path),
                    "filename": self._video_path.name,
                    "source_type": self._video_source_type,
                    "version": self._video_version,
                    **self._video_meta,
                }
            bg_info = None
            if self._bg_bgr is not None and self._bg_path is not None:
                bh, bw = self._bg_bgr.shape[:2]
                bg_info = {
                    "loaded": True,
                    "path": str(self._bg_path),
                    "filename": self._bg_path.name,
                    "width": int(bw),
                    "height": int(bh),
                    "version": self._bg_version,
                }

            return {
                "video": video_info,
                "background": bg_info,
                "dimensions_match": dims_match,
                "dimension_error": mismatch_error,
                "can_process": self._video_meta is not None
                and self._bg_bgr is not None
                and dims_match,
                "preview_mode": self._preview_mode,
                "detection": self._detection_config.to_dict(),
                "refinement": self._refinement_config.to_dict(),
                "interference": dict(self._interference),
                "lighting": self._lighting_monitor.get_status(),
                "export": dict(self._export_status),
            }

    def load_video(
        self, file_path: str, source_type: str = "upload", is_temp: bool = False
    ) -> dict:
        path = Path(file_path)
        meta = probe_video_metadata(path)

        self.cancel_export()
        self._close_preview_cap()

        with self._lock:
            self._delete_temp_video_locked()
            if is_temp:
                # Adopt into VideoService's temp directory so CaptureService can reset cleanly.
                managed_path = self._temp_dir / f"source_{uuid.uuid4().hex[:10]}{path.suffix}"
                shutil.copy2(path, managed_path)
                path = managed_path

            self._video_path = path
            self._video_is_temp = is_temp
            self._video_source_type = source_type
            self._video_meta = meta
            self._video_version += 1
            self._frame_cache.clear()
            logger.info(
                "Loaded video %s (%dx%d, %.2f FPS, %d frames)",
                path.name,
                meta["width"],
                meta["height"],
                meta["fps"],
                meta["frame_count"],
            )
            return self.get_state()

    def load_background_file(self, file_path: str) -> dict:
        path, image = _load_bgr_image(file_path)
        with self._lock:
            self._bg_path = path
            self._bg_bgr = image
            self._bg_version += 1
            self._frame_cache.clear()
            return self.get_state()

    def load_background_array(
        self, image_bgr: np.ndarray, label: str = "Webcam Background Capture"
    ) -> dict:
        if image_bgr is None or image_bgr.ndim != 3 or image_bgr.shape[2] != 3:
            raise ValueError("Captured background image must be a 3-channel BGR image.")
        with self._lock:
            self._bg_path = Path(label)
            self._bg_bgr = image_bgr.copy()
            self._bg_version += 1
            self._frame_cache.clear()
            return self.get_state()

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
            if preview_mode is not None:
                if preview_mode not in VALID_PREVIEW_MODES:
                    raise ValueError(f"Unsupported preview mode: {preview_mode}")
                self._preview_mode = preview_mode  # type: ignore[assignment]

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

    def set_custom_bgr(self, b: int, g: int, r: int) -> dict:
        new_ranges = hsv_ranges_from_bgr(b=b, g=g, r=r)
        with self._lock:
            self._detection_config = ColorDetectionConfig(
                preset="custom",
                ranges=new_ranges,
                sensitivity=self._detection_config.sensitivity,
            )
            return self.get_state()

    def get_background_preview_jpeg(self) -> bytes:
        with self._lock:
            if self._bg_bgr is None:
                raise FileNotFoundError("No background reference loaded.")
            return _encode_preview_jpeg(self._bg_bgr)

    def _read_video_frame(self, video_path: Path, frame_index: int) -> np.ndarray:
        with self._preview_cap_lock:
            if self._preview_cap is None or not self._preview_cap.isOpened():
                self._preview_cap = cv2.VideoCapture(str(video_path))
                self._preview_cap_next_idx = 0

            if frame_index != self._preview_cap_next_idx:
                self._preview_cap.set(cv2.CAP_PROP_POS_FRAMES, frame_index)

            ok, frame = self._preview_cap.read()
            if not ok or frame is None:
                self._preview_cap.set(cv2.CAP_PROP_POS_FRAMES, frame_index)
                ok, frame = self._preview_cap.read()
                if not ok or frame is None:
                    raise ValueError(f"Unable to decode frame {frame_index}.")

            self._preview_cap_next_idx = frame_index + 1
            return frame

    def get_frame_preview_jpeg(
        self, frame_index: int = 0, mode: Optional[str] = None
    ) -> bytes:
        with self._lock:
            if self._video_path is None or self._video_meta is None:
                raise ValueError("No foreground video loaded.")

            selected_mode = mode or self._preview_mode
            if selected_mode not in VALID_PREVIEW_MODES:
                raise ValueError(f"Unsupported preview mode: {selected_mode}")

            max_idx = max(0, self._video_meta["frame_count"] - 1)
            clamped_idx = max(0, min(frame_index, max_idx))

            if selected_mode != "original":
                dims_match, mismatch_error = self._dimensions_info_locked()
                if self._bg_bgr is None:
                    raise ValueError("Load or capture a clean background reference first.")
                if not dims_match:
                    raise ValueError(mismatch_error or "Video and background dimensions do not match.")

            cache_key = (self._config_signature(), clamped_idx, selected_mode)
            if cache_key in self._frame_cache:
                self._frame_cache.move_to_end(cache_key)
                return self._frame_cache[cache_key]

            video_path = self._video_path
            det_cfg = self._detection_config
            ref_cfg = self._refinement_config
            bg_bgr = self._bg_bgr

        frame_bgr = self._read_video_frame(video_path, clamped_idx)

        if selected_mode == "original":
            self._lighting_monitor.evaluate(frame_bgr)
            output = frame_bgr
        else:
            raw_mask = self._detector.detect(frame_bgr, det_cfg)
            refined_mask, secondary_mask, interference = (
                self._mask_processor.refine_with_analysis(raw_mask, ref_cfg)
            )
            self._lighting_monitor.evaluate(frame_bgr)
            with self._lock:
                self._interference = interference
            if selected_mode == "mask":
                output = cv2.cvtColor(refined_mask, cv2.COLOR_GRAY2BGR)
            elif selected_mode == "overlay":
                output = render_detection_overlay(
                    frame_bgr, refined_mask, secondary_mask
                )
            else:
                assert bg_bgr is not None
                output = self._compositor.composite(frame_bgr, refined_mask, bg_bgr)

        jpeg_bytes = _encode_preview_jpeg(output)

        with self._lock:
            self._frame_cache[cache_key] = jpeg_bytes
            while len(self._frame_cache) > MAX_FRAME_CACHE_ITEMS:
                self._frame_cache.popitem(last=False)

        return jpeg_bytes

    def start_export(self, output_path: str) -> dict:
        with self._lock:
            if self._export_status["status"] == "exporting":
                raise RuntimeError("A video export is already in progress.")
            if self._video_path is None or self._video_meta is None:
                raise ValueError("Load or record a foreground video first.")
            if self._bg_bgr is None:
                raise ValueError("Load or capture a clean background reference first.")

            dims_match, mismatch_error = self._dimensions_info_locked()
            if not dims_match:
                raise ValueError(mismatch_error or "Dimensions do not match.")

            out_path = Path(output_path)
            resolved_out = out_path.resolve()
            if resolved_out == self._video_path.resolve():
                raise ValueError("Cannot overwrite the source foreground video.")
            if self._bg_path is not None and resolved_out == self._bg_path.resolve():
                raise ValueError("Cannot overwrite the source background image.")

            out_path.parent.mkdir(parents=True, exist_ok=True)
            total_frames = max(1, int(self._video_meta["frame_count"]))

            self._export_cancel_event.clear()
            self._export_status = {
                "status": "exporting",
                "current_frame": 0,
                "total_frames": total_frames,
                "percent": 0.0,
                "output_path": str(out_path),
                "error": None,
            }

            args = (
                self._video_path,
                dict(self._video_meta),
                self._bg_bgr.copy(),
                self._detection_config,
                self._refinement_config,
                out_path,
            )
            thread = threading.Thread(
                target=self._export_worker,
                args=args,
                name="video-export-worker",
                daemon=True,
            )
            self._export_thread = thread
            thread.start()
            return dict(self._export_status)

    def _export_worker(
        self,
        video_path: Path,
        meta: dict,
        bg_bgr: np.ndarray,
        det_cfg: ColorDetectionConfig,
        ref_cfg: MaskRefinementConfig,
        out_path: Path,
    ) -> None:
        width = int(meta["width"])
        height = int(meta["height"])
        fps = float(meta["fps"] or 30.0)
        total_frames = max(1, int(meta["frame_count"]))
        has_audio = bool(meta.get("has_audio", False))

        cap = cv2.VideoCapture(str(video_path))
        ffmpeg_exe = resolve_ffmpeg_path()
        proc: Optional[subprocess.Popen] = None
        writer: Optional[cv2.VideoWriter] = None

        try:
            if not cap.isOpened():
                raise RuntimeError("Unable to open foreground video for export.")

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
                ]
                if has_audio:
                    cmd.extend(
                        [
                            "-i",
                            str(video_path),
                            "-map",
                            "0:v:0",
                            "-map",
                            "1:a:0?",
                            "-c:a",
                            "aac",
                            "-b:a",
                            "192k",
                        ]
                    )
                else:
                    cmd.append("-an")

                cmd.extend(
                    [
                        "-c:v",
                        "libx264",
                        "-preset",
                        "medium",
                        "-crf",
                        "20",
                        "-pix_fmt",
                        "yuv420p",
                        "-movflags",
                        "+faststart",
                        str(out_path),
                    ]
                )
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
                    raise RuntimeError("Unable to initialize video writer.")

            processed_frames = 0
            while not self._export_cancel_event.is_set():
                ok, frame_bgr = cap.read()
                if not ok or frame_bgr is None:
                    break

                raw_mask = self._detector.detect(frame_bgr, det_cfg)
                refined_mask = self._mask_processor.refine(raw_mask, ref_cfg)
                composited = self._compositor.composite(frame_bgr, refined_mask, bg_bgr)
                self._lighting_monitor.evaluate(frame_bgr)

                if proc is not None and proc.stdin is not None:
                    proc.stdin.write(composited.tobytes())
                elif writer is not None:
                    writer.write(composited)

                processed_frames += 1
                pct = min(100.0, round((processed_frames / total_frames) * 100.0, 1))
                with self._lock:
                    self._export_status["current_frame"] = processed_frames
                    self._export_status["percent"] = pct

            if self._export_cancel_event.is_set():
                if proc is not None:
                    try:
                        if proc.stdin is not None:
                            proc.stdin.close()
                    except Exception:
                        pass
                    proc.terminate()
                    proc.wait(timeout=5)
                if writer is not None:
                    writer.release()
                    writer = None
                out_path.unlink(missing_ok=True)
                with self._lock:
                    self._export_status["status"] = "cancelled"
                    self._export_status["error"] = "Export cancelled by user."
                return

            if proc is not None:
                if proc.stdin is not None:
                    proc.stdin.close()
                ret = proc.wait(timeout=30)
                if ret != 0:
                    raise RuntimeError(f"FFmpeg encoding failed (exit {ret})")
            if writer is not None:
                writer.release()

            with self._lock:
                self._export_status["status"] = "completed"
                self._export_status["percent"] = 100.0
                logger.info("Video export completed: %s", out_path)
        except Exception as exc:
            logger.error("Video export error: %s", exc)
            out_path.unlink(missing_ok=True)
            with self._lock:
                self._export_status["status"] = "error"
                self._export_status["error"] = str(exc)
        finally:
            cap.release()
            if proc is not None and proc.poll() is None:
                proc.kill()
            if writer is not None:
                writer.release()

    def cancel_export(self) -> dict:
        thread: Optional[threading.Thread] = None
        with self._lock:
            if self._export_status["status"] == "exporting":
                self._export_cancel_event.set()
                thread = self._export_thread
        if thread is not None and thread.is_alive():
            thread.join(timeout=6.0)
        with self._lock:
            return dict(self._export_status)

    def cleanup(self) -> None:
        self.cancel_export()
        self._close_preview_cap()
        with self._lock:
            self._delete_temp_video_locked()
            self._frame_cache.clear()
            try:
                for p in self._temp_dir.glob("*"):
                    if p.is_file():
                        p.unlink(missing_ok=True)
            except OSError:
                pass


video_service = VideoService()
