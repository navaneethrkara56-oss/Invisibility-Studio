"""Circular HSV colour-profile estimation from sampled image regions.

Uses OpenCV and NumPy only. Treats Hue (0..179 in OpenCV) as a circular
quantity so red wrap-around across 0/179 is handled naturally.
"""

from __future__ import annotations

import math
from dataclasses import asdict, dataclass

import cv2
import numpy as np

from app.cv.color_detector import HSVRange

MIN_RELIABLE_SAMPLES = 25
MIN_INLIER_SAMPLES = 20
MIN_SATURATION_FILTER = 35
MIN_VALUE_FILTER = 30
MAX_SAMPLES_PER_REGION = 25000


@dataclass(frozen=True)
class SampleRegion:
    """Rectangular sampling region in original image pixel coordinates."""

    x: int
    y: int
    width: int
    height: int

    def __post_init__(self) -> None:
        if self.x < 0 or self.y < 0:
            raise ValueError("Sample region coordinates cannot be negative.")
        if self.width < 2 or self.height < 2:
            raise ValueError("Sample region width and height must be at least 2 pixels.")

    def to_dict(self) -> dict:
        return asdict(self)


def _split_circular_hue_interval(
    center_h: float, low_delta: float, high_delta: float
) -> list[tuple[int, int]]:
    """Map [center_h + low_delta, center_h + high_delta] onto [0, 179] intervals."""
    start = int(math.floor(center_h + low_delta))
    end = int(math.ceil(center_h + high_delta))

    if end - start >= 179:
        return [(0, 179)]

    if start < 0 and end >= 0:
        return [
            (0, min(179, end)),
            (max(0, 180 + start), 179),
        ]
    if end > 179 and start <= 179:
        return [
            (max(0, start), 179),
            (0, min(179, end - 180)),
        ]
    if start < 0 and end < 0:
        return [(max(0, 180 + start), min(179, 180 + end))]
    if start > 179 and end > 179:
        return [(max(0, start - 180), min(179, end - 180))]

    return [(max(0, start), min(179, end))]


def estimate_hsv_profile(
    frame_bgr: np.ndarray, regions: list[SampleRegion]
) -> dict:
    """Estimate wrap-around-safe HSVRange(s) and confidence from sampled regions."""
    if frame_bgr is None or frame_bgr.ndim != 3 or frame_bgr.shape[2] != 3:
        raise ValueError("Input frame must be a 3-channel BGR image.")
    if not regions:
        raise ValueError("Select at least one sampling rectangle.")

    img_h, img_w = frame_bgr.shape[:2]
    sampled_chunks: list[np.ndarray] = []

    for region in regions:
        x2 = region.x + region.width
        y2 = region.y + region.height
        if x2 > img_w or y2 > img_h:
            raise ValueError(
                f"Sample region ({region.x}, {region.y}, {region.width}x{region.height}) "
                f"exceeds image bounds ({img_w}x{img_h})."
            )
        patch = frame_bgr[region.y : y2, region.x : x2]
        flat = patch.reshape(-1, 3)
        if len(flat) > MAX_SAMPLES_PER_REGION:
            step = max(1, len(flat) // MAX_SAMPLES_PER_REGION)
            flat = flat[::step]
        sampled_chunks.append(flat)

    all_bgr = np.vstack(sampled_chunks)
    total_samples = int(len(all_bgr))

    hsv_pixels = cv2.cvtColor(all_bgr.reshape(1, -1, 3), cv2.COLOR_BGR2HSV).reshape(
        -1, 3
    )

    # Filter out low-saturation / near-black pixels (shadows, dark borders)
    reliable_mask = (hsv_pixels[:, 1] >= MIN_SATURATION_FILTER) & (
        hsv_pixels[:, 2] >= MIN_VALUE_FILTER
    )
    reliable = hsv_pixels[reliable_mask]
    reliable_count = int(len(reliable))

    if reliable_count < MIN_RELIABLE_SAMPLES:
        raise ValueError(
            "Insufficient reliable colour samples in the selected regions. "
            "Select a larger, well-lit area of your coloured cloak."
        )

    h_vals = reliable[:, 0].astype(np.float64)
    angles = h_vals * (2.0 * math.pi / 180.0)
    cos_mean = float(np.mean(np.cos(angles)))
    sin_mean = float(np.mean(np.sin(angles)))
    resultant_len = math.hypot(cos_mean, sin_mean)

    if resultant_len < 0.25:
        raise ValueError(
            "Selected regions contain too many conflicting colours. "
            "Draw rectangles tightly over a single cloak colour."
        )

    mean_angle = math.atan2(sin_mean, cos_mean)
    if mean_angle < 0:
        mean_angle += 2.0 * math.pi
    center_h = mean_angle * (180.0 / (2.0 * math.pi))

    # Signed circular offset in [-90, 90)
    deltas = ((h_vals - center_h + 90.0) % 180.0) - 90.0
    abs_deltas = np.abs(deltas)
    mad_h = float(np.median(abs_deltas))
    outlier_thresh = min(28.0, max(12.0, 2.5 * mad_h))

    inlier_mask = abs_deltas <= outlier_thresh
    inliers = reliable[inlier_mask]
    inlier_deltas = deltas[inlier_mask]

    if len(inliers) < MIN_INLIER_SAMPLES:
        raise ValueError(
            "Too many outlier pixels in the selected regions. "
            "Ensure rectangles mostly cover the cloak material."
        )

    # Re-center on median circular offset of inliers
    median_delta = float(np.median(inlier_deltas))
    refined_center_h = (center_h + median_delta) % 180.0
    centered_deltas = inlier_deltas - median_delta

    low_delta = float(np.percentile(centered_deltas, 5)) - 5.0
    high_delta = float(np.percentile(centered_deltas, 95)) + 5.0
    hue_intervals = _split_circular_hue_interval(refined_center_h, low_delta, high_delta)

    s_vals = inliers[:, 1].astype(np.float64)
    v_vals = inliers[:, 2].astype(np.float64)

    s_min = int(np.clip(round(float(np.percentile(s_vals, 5))) - 15, 25, 255))
    s_max = int(np.clip(round(float(np.percentile(s_vals, 95))) + 20, s_min, 255))
    v_min = int(np.clip(round(float(np.percentile(v_vals, 5))) - 20, 25, 255))
    v_max = int(np.clip(round(float(np.percentile(v_vals, 95))) + 25, v_min, 255))

    ranges = [
        HSVRange(
            h_min=h_lo,
            h_max=h_hi,
            s_min=s_min,
            s_max=s_max,
            v_min=v_min,
            v_max=v_max,
        )
        for h_lo, h_hi in hue_intervals
    ]

    inlier_ratio = len(inliers) / float(total_samples)
    sat_score = min(1.0, float(np.median(s_vals)) / 180.0)
    confidence = round(
        float(
            np.clip(
                0.50 * resultant_len + 0.30 * inlier_ratio + 0.20 * sat_score,
                0.0,
                0.99,
            )
        ),
        2,
    )
    if confidence >= 0.78:
        confidence_label = "high"
    elif confidence >= 0.55:
        confidence_label = "medium"
    else:
        confidence_label = "low"

    return {
        "ranges": [r.to_dict() for r in ranges],
        "sensitivity": 50,
        "sample_count": total_samples,
        "reliable_count": reliable_count,
        "inlier_count": int(len(inliers)),
        "confidence": confidence,
        "confidence_label": confidence_label,
        "circular_hue_center": round(refined_center_h, 1),
    }
