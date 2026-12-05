"""Traditional HSV colour detection using OpenCV and NumPy.

Strictly uses deterministic colour-space thresholding (cv2.cvtColor + cv2.inRange).
No AI/ML models or external APIs are used.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Literal

import cv2
import numpy as np

ColorPresetName = Literal[
    "red", "green", "blue", "yellow", "magenta", "cyan", "custom"
]

VALID_PRESETS: tuple[str, ...] = (
    "red",
    "green",
    "blue",
    "yellow",
    "magenta",
    "cyan",
    "custom",
)


@dataclass(frozen=True)
class HSVRange:
    """OpenCV HSV bounds: H in [0, 179], S in [0, 255], V in [0, 255]."""

    h_min: int
    h_max: int
    s_min: int
    s_max: int
    v_min: int
    v_max: int

    def __post_init__(self) -> None:
        if not (0 <= self.h_min <= 179 and 0 <= self.h_max <= 179):
            raise ValueError("Hue bounds must be between 0 and 179.")
        if self.h_min > self.h_max:
            raise ValueError("h_min cannot exceed h_max.")
        if not (0 <= self.s_min <= 255 and 0 <= self.s_max <= 255):
            raise ValueError("Saturation bounds must be between 0 and 255.")
        if self.s_min > self.s_max:
            raise ValueError("s_min cannot exceed s_max.")
        if not (0 <= self.v_min <= 255 and 0 <= self.v_max <= 255):
            raise ValueError("Value bounds must be between 0 and 255.")
        if self.v_min > self.v_max:
            raise ValueError("v_min cannot exceed v_max.")

    def to_dict(self) -> dict:
        return asdict(self)


PRESET_HSV_RANGES: dict[str, list[HSVRange]] = {
    # Red wraps across 0/179 in OpenCV's [0, 179] hue scale.
    "red": [
        HSVRange(h_min=0, h_max=10, s_min=100, s_max=255, v_min=70, v_max=255),
        HSVRange(h_min=170, h_max=179, s_min=100, s_max=255, v_min=70, v_max=255),
    ],
    "green": [
        HSVRange(h_min=35, h_max=85, s_min=80, s_max=255, v_min=60, v_max=255),
    ],
    "blue": [
        HSVRange(h_min=95, h_max=130, s_min=90, s_max=255, v_min=60, v_max=255),
    ],
    "yellow": [
        HSVRange(h_min=20, h_max=34, s_min=100, s_max=255, v_min=80, v_max=255),
    ],
    "magenta": [
        HSVRange(h_min=140, h_max=169, s_min=90, s_max=255, v_min=70, v_max=255),
    ],
    "cyan": [
        HSVRange(h_min=86, h_max=98, s_min=90, s_max=255, v_min=70, v_max=255),
    ],
    "custom": [
        HSVRange(h_min=35, h_max=85, s_min=80, s_max=255, v_min=60, v_max=255),
    ],
}


@dataclass
class ColorDetectionConfig:
    preset: str = "red"
    ranges: list[HSVRange] = field(
        default_factory=lambda: list(PRESET_HSV_RANGES["red"])
    )
    sensitivity: int = 50  # 0 (strict) to 100 (wide), 50 = neutral

    def __post_init__(self) -> None:
        if self.preset not in VALID_PRESETS:
            raise ValueError(f"Unsupported colour preset: {self.preset}")
        if not self.ranges:
            raise ValueError("At least one HSVRange must be provided.")
        if not (0 <= self.sensitivity <= 100):
            raise ValueError("Sensitivity must be between 0 and 100.")

    def to_dict(self) -> dict:
        return {
            "preset": self.preset,
            "ranges": [r.to_dict() for r in self.ranges],
            "sensitivity": self.sensitivity,
        }


def get_preset_ranges(preset: str) -> list[HSVRange]:
    """Return a copy of the default HSV ranges for a preset."""
    if preset not in PRESET_HSV_RANGES:
        raise ValueError(f"Unknown colour preset: {preset}")
    return list(PRESET_HSV_RANGES[preset])


def hsv_ranges_from_bgr(
    b: int,
    g: int,
    r: int,
    hue_tolerance: int = 12,
    sat_min_floor: int = 50,
    val_min_floor: int = 45,
) -> list[HSVRange]:
    """Convert a sampled BGR pixel into wrap-around-safe HSVRange(s)."""
    pixel = np.uint8([[[int(np.clip(b, 0, 255)), int(np.clip(g, 0, 255)), int(np.clip(r, 0, 255))]]])
    hsv = cv2.cvtColor(pixel, cv2.COLOR_BGR2HSV)[0][0]
    h = int(hsv[0])
    s = int(hsv[1])
    v = int(hsv[2])

    s_min = max(sat_min_floor, s - 70)
    v_min = max(val_min_floor, v - 75)
    low_h = h - hue_tolerance
    high_h = h + hue_tolerance

    if low_h < 0:
        return [
            HSVRange(h_min=0, h_max=min(179, high_h), s_min=s_min, s_max=255, v_min=v_min, v_max=255),
            HSVRange(h_min=max(0, 180 + low_h), h_max=179, s_min=s_min, s_max=255, v_min=v_min, v_max=255),
        ]
    if high_h > 179:
        return [
            HSVRange(h_min=max(0, low_h), h_max=179, s_min=s_min, s_max=255, v_min=v_min, v_max=255),
            HSVRange(h_min=0, h_max=min(179, high_h - 180), s_min=s_min, s_max=255, v_min=v_min, v_max=255),
        ]
    return [
        HSVRange(h_min=low_h, h_max=high_h, s_min=s_min, s_max=255, v_min=v_min, v_max=255)
    ]


class ColorDetector:
    """Stateless HSV colour detector reusable across Live, Photo, and Video studios."""

    @staticmethod
    def _apply_sensitivity(hsv_range: HSVRange, sensitivity: int) -> tuple[np.ndarray, np.ndarray]:
        # Neutral sensitivity = 50 -> delta = 0.
        # Higher sensitivity widens hue/saturation/value acceptance; lower tightens it.
        offset = (sensitivity - 50) / 50.0  # [-1.0, +1.0]
        hue_delta = int(round(offset * 8))
        sv_delta = int(round(offset * 40))

        h_min = int(np.clip(hsv_range.h_min - hue_delta, 0, 179))
        h_max = int(np.clip(hsv_range.h_max + hue_delta, 0, 179))
        if h_min > h_max:
            h_min, h_max = hsv_range.h_min, hsv_range.h_max

        s_min = int(np.clip(hsv_range.s_min - sv_delta, 0, 255))
        s_max = int(np.clip(hsv_range.s_max, 0, 255))
        if s_min > s_max:
            s_min = s_max

        v_min = int(np.clip(hsv_range.v_min - sv_delta, 0, 255))
        v_max = int(np.clip(hsv_range.v_max, 0, 255))
        if v_min > v_max:
            v_min = v_max

        lower = np.array([h_min, s_min, v_min], dtype=np.uint8)
        upper = np.array([h_max, s_max, v_max], dtype=np.uint8)
        return lower, upper

    def detect(self, frame_bgr: np.ndarray, config: ColorDetectionConfig) -> np.ndarray:
        """Convert a BGR frame to HSV and return a binary uint8 mask (0 or 255)."""
        if frame_bgr is None or frame_bgr.ndim != 3 or frame_bgr.shape[2] != 3:
            raise ValueError("Input frame must be a 3-channel BGR image.")

        hsv_frame = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2HSV)
        combined_mask: np.ndarray | None = None

        for hsv_range in config.ranges:
            lower, upper = self._apply_sensitivity(hsv_range, config.sensitivity)
            part_mask = cv2.inRange(hsv_frame, lower, upper)
            if combined_mask is None:
                combined_mask = part_mask
            else:
                combined_mask = cv2.bitwise_or(combined_mask, part_mask)

        if combined_mask is None:
            return np.zeros(frame_bgr.shape[:2], dtype=np.uint8)
        return combined_mask
