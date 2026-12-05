"""Morphological mask refinement, spatial filtering, and interference analysis."""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Optional

import cv2
import numpy as np


@dataclass
class MaskRefinementConfig:
    noise_removal: int = 2                # Opening iterations (0..5)
    kernel_size: int = 5                  # Odd integer (3..21)
    edge_feather: int = 0                 # Gaussian blur strength (0 = disabled, 1..15)
    min_component_area: int = 150         # Minimum connected-component area in pixels (0..50000)
    min_area_ratio_percent: float = 0.0   # Optional relative min area (% of frame, 0.0..5.0)
    spatial_filtering_enabled: bool = True

    def __post_init__(self) -> None:
        if not (0 <= self.noise_removal <= 5):
            raise ValueError("noise_removal must be between 0 and 5.")
        if not (3 <= self.kernel_size <= 21) or self.kernel_size % 2 == 0:
            raise ValueError("kernel_size must be an odd integer between 3 and 21.")
        if not (0 <= self.edge_feather <= 15):
            raise ValueError("edge_feather must be between 0 and 15.")
        if not (0 <= self.min_component_area <= 50000):
            raise ValueError("min_component_area must be between 0 and 50000.")
        if not (0.0 <= self.min_area_ratio_percent <= 5.0):
            raise ValueError("min_area_ratio_percent must be between 0.0 and 5.0.")

    def to_dict(self) -> dict:
        return asdict(self)


class MaskProcessor:
    """Refines binary cloak masks with morphology, connected-component filtering, and feathering."""

    def refine(self, mask: np.ndarray, config: MaskRefinementConfig) -> np.ndarray:
        """Return the final refined mask without mutating the input."""
        final_mask, _, _ = self.refine_with_analysis(mask, config)
        return final_mask

    def refine_with_analysis(
        self, mask: np.ndarray, config: MaskRefinementConfig
    ) -> tuple[np.ndarray, Optional[np.ndarray], dict]:
        """Refine mask and return (final_mask, secondary_mask, interference_analysis)."""
        if mask is None or mask.ndim != 2:
            raise ValueError("Input mask must be a 2D single-channel image.")

        morph = mask
        kernel = cv2.getStructuringElement(
            cv2.MORPH_ELLIPSE, (config.kernel_size, config.kernel_size)
        )

        if config.noise_removal > 0:
            morph = cv2.morphologyEx(
                morph,
                cv2.MORPH_OPEN,
                kernel,
                iterations=config.noise_removal,
            )

        morph = cv2.morphologyEx(morph, cv2.MORPH_CLOSE, kernel, iterations=1)

        total_pixels = int(morph.shape[0] * morph.shape[1])
        binary_u8 = (morph > 127).astype(np.uint8)

        num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(
            binary_u8, connectivity=8
        )
        raw_component_count = max(0, int(num_labels - 1))

        if config.spatial_filtering_enabled:
            ratio_px = int(
                round(total_pixels * (config.min_area_ratio_percent / 100.0))
            )
            effective_min_area = max(config.min_component_area, ratio_px)
        else:
            effective_min_area = 0

        kept_areas: list[tuple[int, int]] = []  # (label_id, area)
        removed_count = 0
        removed_area = 0

        for label_id in range(1, num_labels):
            area = int(stats[label_id, cv2.CC_STAT_AREA])
            if area >= effective_min_area:
                kept_areas.append((label_id, area))
            else:
                removed_count += 1
                removed_area += area

        if not config.spatial_filtering_enabled or removed_count == 0:
            filtered = (binary_u8 * 255).astype(np.uint8)
        elif not kept_areas:
            filtered = np.zeros_like(morph, dtype=np.uint8)
        else:
            keep_lookup = np.zeros(num_labels, dtype=np.uint8)
            for label_id, _ in kept_areas:
                keep_lookup[label_id] = 255
            filtered = keep_lookup[labels]

        # Identify secondary disconnected components for optional overlay highlighting.
        secondary_mask: Optional[np.ndarray] = None
        kept_count = len(kept_areas)
        small_thresh = max(600, effective_min_area * 3) if effective_min_area > 0 else 600
        sig_thresh = max(300, effective_min_area)

        isolated_small_count = sum(1 for _, area in kept_areas if area < small_thresh)
        disconnected_significant_count = 0

        if kept_count > 1:
            kept_sorted = sorted(kept_areas, key=lambda x: x[1], reverse=True)
            secondary_labels = [
                lid for lid, area in kept_sorted[1:] if area >= sig_thresh
            ]
            disconnected_significant_count = len(secondary_labels)
            if secondary_labels:
                sec_lookup = np.zeros(num_labels, dtype=np.uint8)
                for lid in secondary_labels:
                    sec_lookup[lid] = 255
                secondary_mask = sec_lookup[labels]

        if config.edge_feather > 0:
            blur_k = config.edge_feather * 2 + 1
            final_mask = cv2.GaussianBlur(filtered, (blur_k, blur_k), 0)
        else:
            final_mask = filtered

        kept_pixels = sum(area for _, area in kept_areas)
        coverage_percent = (
            round((kept_pixels / float(total_pixels)) * 100.0, 2)
            if total_pixels > 0
            else 0.0
        )

        warning = False
        message: Optional[str] = None
        if coverage_percent >= 55.0:
            warning = True
            message = (
                f"High matching-colour coverage ({coverage_percent}%). "
                "Background surfaces or other objects with similar colours may also be replaced."
            )
        elif disconnected_significant_count >= 2:
            warning = True
            message = (
                f"{kept_count} disconnected matching-colour regions detected. "
                "Other objects with similar colours may also be replaced."
            )
        elif isolated_small_count >= 4:
            warning = True
            message = (
                f"{isolated_small_count} small isolated matching-colour regions detected. "
                "Consider increasing Minimum Area or adjusting HSV sensitivity."
            )

        analysis = {
            "component_count": kept_count,
            "raw_component_count": raw_component_count,
            "removed_component_count": removed_count,
            "isolated_small_count": isolated_small_count,
            "disconnected_significant_count": disconnected_significant_count,
            "coverage_percent": coverage_percent,
            "effective_min_area": effective_min_area,
            "interference_warning": warning,
            "interference_message": message,
        }
        return final_mask, secondary_mask, analysis


def render_detection_overlay(
    frame_bgr: np.ndarray,
    mask: np.ndarray,
    secondary_mask: Optional[np.ndarray] = None,
) -> np.ndarray:
    """Render a highlighted detection overlay without mutating frame_bgr."""
    overlay = frame_bgr.copy()
    binary = mask > 127
    if np.any(binary):
        highlight = np.array([220, 195, 45], dtype=np.float32)
        overlay_pixels = overlay[binary].astype(np.float32)
        overlay[binary] = np.clip(
            overlay_pixels * 0.45 + highlight * 0.55, 0, 255
        ).astype(np.uint8)

        binary_u8 = binary.astype(np.uint8) * 255
        contours, _ = cv2.findContours(
            binary_u8, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE
        )
        cv2.drawContours(overlay, contours, -1, (245, 220, 70), 2)

    if secondary_mask is not None:
        sec_binary = secondary_mask > 127
        if np.any(sec_binary):
            amber = np.array([40, 170, 250], dtype=np.float32)
            sec_pixels = overlay[sec_binary].astype(np.float32)
            overlay[sec_binary] = np.clip(
                sec_pixels * 0.40 + amber * 0.60, 0, 255
            ).astype(np.uint8)
            sec_u8 = sec_binary.astype(np.uint8) * 255
            sec_contours, _ = cv2.findContours(
                sec_u8, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE
            )
            cv2.drawContours(overlay, sec_contours, -1, (50, 185, 255), 2)

    return overlay
