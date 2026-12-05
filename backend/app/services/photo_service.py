"""Still-image processing service for Photo Studio.

Reuses ColorDetector, MaskProcessor, and BackgroundCompositor so Live Studio
and Photo Studio share the exact same traditional HSV computer-vision engine.
"""

from __future__ import annotations

import logging
import threading
from pathlib import Path
from typing import Literal, Optional

import cv2
import numpy as np

from app.cv.background_compositor import BackgroundCompositor
from app.cv.color_detector import (
    ColorDetectionConfig,
    ColorDetector,
    HSVRange,
    get_preset_ranges,
    hsv_ranges_from_bgr,
)
from app.cv.mask_processor import (
    MaskProcessor,
    MaskRefinementConfig,
    render_detection_overlay,
)

logger = logging.getLogger("invisibility_studio.photo")

SUPPORTED_IMAGE_EXTENSIONS: frozenset[str] = frozenset(
    {".jpg", ".jpeg", ".png", ".bmp", ".webp"}
)
PhotoPreviewMode = Literal["original", "mask", "overlay", "invisibility"]
VALID_PREVIEW_MODES: tuple[str, ...] = ("original", "mask", "overlay", "invisibility")
MAX_PREVIEW_DIM = 1600


def _encode_preview_jpeg(image_bgr: np.ndarray, quality: int = 85) -> bytes:
    """Encode a BGR image for UI display, downscaling only large previews."""
    h, w = image_bgr.shape[:2]
    max_dim = max(h, w)
    target = image_bgr
    if max_dim > MAX_PREVIEW_DIM:
        scale = MAX_PREVIEW_DIM / float(max_dim)
        target = cv2.resize(
            image_bgr,
            (max(1, int(round(w * scale))), max(1, int(round(h * scale)))),
            interpolation=cv2.INTER_AREA,
        )
    ok, buf = cv2.imencode(".jpg", target, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
    if not ok:
        raise RuntimeError("Failed to encode preview image.")
    return buf.tobytes()


def _load_bgr_image(file_path: str) -> tuple[Path, np.ndarray]:
    path = Path(file_path)
    if not path.exists() or not path.is_file():
        raise FileNotFoundError(f"Image file not found: {file_path}")
    if path.suffix.lower() not in SUPPORTED_IMAGE_EXTENSIONS:
        raise ValueError(
            f"Unsupported image format '{path.suffix}'. "
            "Supported formats: JPG, JPEG, PNG, BMP, WebP."
        )
    image = cv2.imread(str(path), cv2.IMREAD_COLOR)
    if image is None or image.ndim != 3 or image.shape[2] != 3:
        raise ValueError(f"Unable to decode image file: {path.name}")
    return path, image


class PhotoService:
    """Stateful session manager for Photo Studio still-image compositing."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._detector = ColorDetector()
        self._mask_processor = MaskProcessor()
        self._compositor = BackgroundCompositor()

        self._fg_path: Optional[Path] = None
        self._fg_bgr: Optional[np.ndarray] = None
        self._fg_version: int = 0

        self._bg_path: Optional[Path] = None
        self._bg_bgr: Optional[np.ndarray] = None
        self._bg_version: int = 0

        self._detection_config = ColorDetectionConfig()
        self._refinement_config = MaskRefinementConfig()
        self._preview_mode: PhotoPreviewMode = "invisibility"

        self._cache_key: Optional[tuple] = None
        self._cached_mask: Optional[np.ndarray] = None
        self._cached_secondary_mask: Optional[np.ndarray] = None
        self._cached_composite: Optional[np.ndarray] = None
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

    def _config_signature(self) -> tuple:
        ranges_key = tuple(
            (r.h_min, r.h_max, r.s_min, r.s_max, r.v_min, r.v_max)
            for r in self._detection_config.ranges
        )
        return (
            self._fg_version,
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

    def _invalidate_cache_locked(self) -> None:
        self._cache_key = None
        self._cached_mask = None
        self._cached_secondary_mask = None
        self._cached_composite = None
        self._cloak_detected = False
        self._coverage_percent = 0.0

    def _dimensions_info_locked(self) -> tuple[bool, Optional[str]]:
        if self._fg_bgr is None or self._bg_bgr is None:
            return False, None
        fh, fw = self._fg_bgr.shape[:2]
        bh, bw = self._bg_bgr.shape[:2]
        if (fh, fw) != (bh, bw):
            return (
                False,
                f"Dimension mismatch: foreground is {fw}x{fh}, but clean background "
                f"is {bw}x{bh}. Both photographs must have identical dimensions.",
            )
        return True, None

    def get_state(self) -> dict:
        with self._lock:
            dims_match, mismatch_error = self._dimensions_info_locked()
            fg_info = None
            if self._fg_bgr is not None and self._fg_path is not None:
                fh, fw = self._fg_bgr.shape[:2]
                fg_info = {
                    "loaded": True,
                    "path": str(self._fg_path),
                    "filename": self._fg_path.name,
                    "width": int(fw),
                    "height": int(fh),
                    "version": self._fg_version,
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
                "foreground": fg_info,
                "background": bg_info,
                "dimensions_match": dims_match,
                "dimension_error": mismatch_error,
                "can_process": self._fg_bgr is not None
                and self._bg_bgr is not None
                and dims_match,
                "has_result": self._cached_composite is not None and dims_match,
                "preview_mode": self._preview_mode,
                "detection": self._detection_config.to_dict(),
                "refinement": self._refinement_config.to_dict(),
                "status": {
                    "cloak_detected": self._cloak_detected,
                    "coverage_percent": self._coverage_percent,
                },
                "interference": dict(self._interference),
            }

    def load_foreground_array(
        self, image_bgr: np.ndarray, label: str = "Webcam Capture"
    ) -> dict:
        if image_bgr is None or image_bgr.ndim != 3 or image_bgr.shape[2] != 3:
            raise ValueError("Captured foreground image must be a 3-channel BGR image.")
        with self._lock:
            self._fg_path = Path(label)
            self._fg_bgr = image_bgr.copy()
            self._fg_version += 1
            self._invalidate_cache_locked()
            logger.info(
                "Loaded captured foreground photo (%dx%d)",
                image_bgr.shape[1],
                image_bgr.shape[0],
            )
            return self.get_state()

    def load_background_array(
        self, image_bgr: np.ndarray, label: str = "Webcam Capture"
    ) -> dict:
        if image_bgr is None or image_bgr.ndim != 3 or image_bgr.shape[2] != 3:
            raise ValueError("Captured background image must be a 3-channel BGR image.")
        with self._lock:
            self._bg_path = Path(label)
            self._bg_bgr = image_bgr.copy()
            self._bg_version += 1
            self._invalidate_cache_locked()
            logger.info(
                "Loaded captured background photo (%dx%d)",
                image_bgr.shape[1],
                image_bgr.shape[0],
            )
            return self.get_state()

    def load_foreground(self, file_path: str) -> dict:
        path, image = _load_bgr_image(file_path)
        with self._lock:
            self._fg_path = path
            self._fg_bgr = image
            self._fg_version += 1
            self._invalidate_cache_locked()
            logger.info("Loaded foreground photo %s (%dx%d)", path.name, image.shape[1], image.shape[0])
            return self.get_state()

    def load_background(self, file_path: str) -> dict:
        path, image = _load_bgr_image(file_path)
        with self._lock:
            self._bg_path = path
            self._bg_bgr = image
            self._bg_version += 1
            self._invalidate_cache_locked()
            logger.info("Loaded background photo %s (%dx%d)", path.name, image.shape[1], image.shape[0])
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

    def set_custom_bgr(self, b: int, g: int, r: int) -> dict:
        new_ranges = hsv_ranges_from_bgr(b=b, g=g, r=r)
        with self._lock:
            self._detection_config = ColorDetectionConfig(
                preset="custom",
                ranges=new_ranges,
                sensitivity=self._detection_config.sensitivity,
            )
            return self.get_state()

    def _ensure_processed_locked(self) -> tuple[np.ndarray, np.ndarray]:
        if self._fg_bgr is None or self._bg_bgr is None:
            raise ValueError("Import both a foreground photo and a clean background photo.")

        dims_match, mismatch_error = self._dimensions_info_locked()
        if not dims_match:
            raise ValueError(mismatch_error or "Image dimensions do not match.")

        sig = self._config_signature()
        if (
            self._cache_key == sig
            and self._cached_mask is not None
            and self._cached_composite is not None
        ):
            return self._cached_mask, self._cached_composite

        raw_mask = self._detector.detect(self._fg_bgr, self._detection_config)
        refined_mask, secondary_mask, interference = (
            self._mask_processor.refine_with_analysis(
                raw_mask, self._refinement_config
            )
        )
        composited = self._compositor.composite(
            self._fg_bgr, refined_mask, self._bg_bgr
        )

        coverage = float(interference["coverage_percent"])

        self._cache_key = sig
        self._cached_mask = refined_mask
        self._cached_secondary_mask = secondary_mask
        self._cached_composite = composited
        self._cloak_detected = coverage >= 0.1
        self._coverage_percent = coverage
        self._interference = interference
        return refined_mask, composited

    def process(self) -> dict:
        """Compute (or reuse cached) mask and composite for the loaded photos."""
        with self._lock:
            self._ensure_processed_locked()
            return self.get_state()

    def get_source_preview_jpeg(self, target: Literal["foreground", "background"]) -> bytes:
        with self._lock:
            img = self._fg_bgr if target == "foreground" else self._bg_bgr
            if img is None:
                raise FileNotFoundError(f"No {target} image loaded.")
            return _encode_preview_jpeg(img)

    def get_result_preview_jpeg(self, mode: Optional[str] = None) -> bytes:
        with self._lock:
            if mode is not None:
                if mode not in VALID_PREVIEW_MODES:
                    raise ValueError(f"Unsupported preview mode: {mode}")
                selected_mode = mode
            else:
                selected_mode = self._preview_mode

            if self._fg_bgr is None:
                raise ValueError("No foreground image loaded.")

            if selected_mode == "original":
                return _encode_preview_jpeg(self._fg_bgr)

            mask, composited = self._ensure_processed_locked()
            if selected_mode == "mask":
                return _encode_preview_jpeg(cv2.cvtColor(mask, cv2.COLOR_GRAY2BGR))
            if selected_mode == "overlay":
                return _encode_preview_jpeg(
                    render_detection_overlay(
                        self._fg_bgr, mask, self._cached_secondary_mask
                    )
                )
            return _encode_preview_jpeg(composited)

    def export(
        self,
        output_path: str,
        fmt: Literal["png", "jpeg"] = "png",
        quality: int = 95,
    ) -> dict:
        """Export only the final composited image at full original dimensions."""
        with self._lock:
            _, composited = self._ensure_processed_locked()
            out_path = Path(output_path)

            if fmt not in ("png", "jpeg"):
                raise ValueError("Export format must be 'png' or 'jpeg'.")

            resolved_out = out_path.resolve()
            if self._fg_path is not None and resolved_out == self._fg_path.resolve():
                raise ValueError("Cannot overwrite the source foreground image.")
            if self._bg_path is not None and resolved_out == self._bg_path.resolve():
                raise ValueError("Cannot overwrite the source background image.")

            out_path.parent.mkdir(parents=True, exist_ok=True)
            params = (
                [int(cv2.IMWRITE_JPEG_QUALITY), int(np.clip(quality, 1, 100))]
                if fmt == "jpeg"
                else [int(cv2.IMWRITE_PNG_COMPRESSION), 3]
            )
            ok = cv2.imwrite(str(out_path), composited, params)
            if not ok:
                raise RuntimeError(f"Failed to write exported image to {out_path}")

            h, w = composited.shape[:2]
            return {
                "output_path": str(out_path),
                "format": fmt,
                "width": int(w),
                "height": int(h),
                "file_size_bytes": out_path.stat().st_size,
            }


photo_service = PhotoService()
