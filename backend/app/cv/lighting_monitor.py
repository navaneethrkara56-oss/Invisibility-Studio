"""Lightweight classical lighting-change monitor using OpenCV and NumPy.

Stores only compact numerical statistics (luminance percentiles, mean/median,
and BGR channel averages). Never stores full image frames or modifies HSV
profiles automatically.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Optional

import cv2
import numpy as np

from app.cv.profile_estimator import SampleRegion

LIGHTING_WARNING_MESSAGE = (
    "Lighting conditions have changed. Cloak detection may be less accurate. "
    "Consider recalibrating your cloak colour profile."
)

ANALYSIS_MAX_WIDTH = 240


@dataclass(frozen=True)
class LightingBaseline:
    """Compact scene-illumination baseline statistics."""

    mean_luma: float
    median_luma: float
    p10_luma: float
    p90_luma: float
    mean_b: float
    mean_g: float
    mean_r: float
    source: str = "full_frame_fallback"

    def to_dict(self) -> dict:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict) -> "LightingBaseline":
        return cls(
            mean_luma=float(data["mean_luma"]),
            median_luma=float(data["median_luma"]),
            p10_luma=float(data["p10_luma"]),
            p90_luma=float(data["p90_luma"]),
            mean_b=float(data["mean_b"]),
            mean_g=float(data["mean_g"]),
            mean_r=float(data["mean_r"]),
            source=str(data.get("source", "full_frame_fallback")),
        )


def _extract_frame_stats(
    frame_bgr: np.ndarray, mask: Optional[np.ndarray] = None
) -> tuple[float, float, float, float, float, float, float]:
    h, w = frame_bgr.shape[:2]
    target_bgr = frame_bgr
    target_mask = mask
    if w > ANALYSIS_MAX_WIDTH:
        scale = ANALYSIS_MAX_WIDTH / float(w)
        new_w = ANALYSIS_MAX_WIDTH
        new_h = max(1, int(round(h * scale)))
        target_bgr = cv2.resize(frame_bgr, (new_w, new_h), interpolation=cv2.INTER_AREA)
        if target_mask is not None:
            target_mask = cv2.resize(
                target_mask, (new_w, new_h), interpolation=cv2.INTER_NEAREST
            )

    lab = cv2.cvtColor(target_bgr, cv2.COLOR_BGR2LAB)
    luma = lab[:, :, 0]

    if target_mask is not None and np.count_nonzero(target_mask) >= 50:
        sel = target_mask > 0
        l_vals = luma[sel]
        bgr_vals = target_bgr[sel]
    else:
        l_vals = luma.reshape(-1)
        bgr_vals = target_bgr.reshape(-1, 3)

    mean_luma = float(np.mean(l_vals))
    median_luma = float(np.median(l_vals))
    p10_luma = float(np.percentile(l_vals, 10))
    p90_luma = float(np.percentile(l_vals, 90))
    mean_b = float(np.mean(bgr_vals[:, 0]))
    mean_g = float(np.mean(bgr_vals[:, 1]))
    mean_r = float(np.mean(bgr_vals[:, 2]))
    return (
        round(mean_luma, 2),
        round(median_luma, 2),
        round(p10_luma, 2),
        round(p90_luma, 2),
        round(mean_b, 2),
        round(mean_g, 2),
        round(mean_r, 2),
    )


def compute_lighting_baseline(
    frame_bgr: np.ndarray,
    exclude_regions: Optional[list[SampleRegion]] = None,
) -> LightingBaseline:
    """Compute scene lighting baseline, preferring pixels outside cloak regions."""
    if frame_bgr is None or frame_bgr.ndim != 3 or frame_bgr.shape[2] != 3:
        raise ValueError("Input frame must be a 3-channel BGR image.")

    h, w = frame_bgr.shape[:2]
    source = "full_frame_fallback"
    include_mask: Optional[np.ndarray] = None

    if exclude_regions:
        mask = np.full((h, w), 255, dtype=np.uint8)
        for region in exclude_regions:
            x1 = max(0, region.x)
            y1 = max(0, region.y)
            x2 = min(w, region.x + region.width)
            y2 = min(h, region.y + region.height)
            if x2 > x1 and y2 > y1:
                mask[y1:y2, x1:x2] = 0
        outside_ratio = float(np.count_nonzero(mask)) / float(h * w)
        if outside_ratio >= 0.20:
            include_mask = mask
            source = "outside_regions"

    mean_l, med_l, p10_l, p90_l, mb, mg, mr = _extract_frame_stats(
        frame_bgr, include_mask
    )
    return LightingBaseline(
        mean_luma=mean_l,
        median_luma=med_l,
        p10_luma=p10_l,
        p90_luma=p90_l,
        mean_b=mb,
        mean_g=mg,
        mean_r=mr,
        source=source,
    )


class LightingMonitor:
    """Temporal-smoothed monitor comparing incoming frames against a LightingBaseline."""

    def __init__(
        self,
        luma_delta_threshold: float = 24.0,
        spread_delta_threshold: float = 26.0,
        color_temp_threshold: float = 18.0,
        confirm_frames: int = 5,
        ema_alpha: float = 0.35,
    ) -> None:
        self.luma_delta_threshold = luma_delta_threshold
        self.spread_delta_threshold = spread_delta_threshold
        self.color_temp_threshold = color_temp_threshold
        self.confirm_frames = max(1, confirm_frames)
        self.ema_alpha = ema_alpha

        self._baseline: Optional[LightingBaseline] = None
        self._ema_luma: Optional[float] = None
        self._ema_spread: Optional[float] = None
        self._ema_rb_balance: Optional[float] = None
        self._deviating_streak: int = 0
        self._recovery_streak: int = 0
        self._warning_active: bool = False
        self._last_luma_delta: float = 0.0
        self._last_color_shift: float = 0.0

    @property
    def baseline(self) -> Optional[LightingBaseline]:
        return self._baseline

    def set_baseline(self, baseline: Optional[LightingBaseline]) -> None:
        """Set or clear the lighting baseline and reset warning state."""
        self._baseline = baseline
        self._ema_luma = None
        self._ema_spread = None
        self._ema_rb_balance = None
        self._deviating_streak = 0
        self._recovery_streak = 0
        self._warning_active = False
        self._last_luma_delta = 0.0
        self._last_color_shift = 0.0

    def reset_state(self) -> None:
        self.set_baseline(self._baseline)

    def get_status(self) -> dict:
        return {
            "has_baseline": self._baseline is not None,
            "warning_active": self._warning_active,
            "message": LIGHTING_WARNING_MESSAGE if self._warning_active else None,
            "luma_delta": round(self._last_luma_delta, 1),
            "color_shift": round(self._last_color_shift, 1),
            "baseline_luma": self._baseline.median_luma if self._baseline else None,
            "current_luma": round(self._ema_luma, 1) if self._ema_luma is not None else None,
        }

    def evaluate(self, frame_bgr: np.ndarray) -> dict:
        """Evaluate an incoming frame against the baseline using EMA + consecutive confirmation."""
        if self._baseline is None:
            return self.get_status()

        mean_l, med_l, p10_l, p90_l, mb, _mg, mr = _extract_frame_stats(frame_bgr)
        frame_luma = 0.5 * mean_l + 0.5 * med_l
        frame_spread = p90_l - p10_l
        frame_rb = mr - mb

        if self._ema_luma is None:
            self._ema_luma = frame_luma
            self._ema_spread = frame_spread
            self._ema_rb_balance = frame_rb
        else:
            a = self.ema_alpha
            self._ema_luma = a * frame_luma + (1.0 - a) * self._ema_luma
            self._ema_spread = a * frame_spread + (1.0 - a) * (self._ema_spread or frame_spread)
            self._ema_rb_balance = a * frame_rb + (1.0 - a) * (self._ema_rb_balance or frame_rb)

        base_luma = 0.5 * self._baseline.mean_luma + 0.5 * self._baseline.median_luma
        base_spread = self._baseline.p90_luma - self._baseline.p10_luma
        base_rb = self._baseline.mean_r - self._baseline.mean_b

        luma_delta = abs(self._ema_luma - base_luma)
        spread_delta = abs((self._ema_spread or base_spread) - base_spread)
        color_shift = abs((self._ema_rb_balance or base_rb) - base_rb)

        self._last_luma_delta = luma_delta
        self._last_color_shift = color_shift

        raw_luma_delta = abs(frame_luma - base_luma)
        raw_spread_delta = abs(frame_spread - base_spread)
        raw_color_shift = abs(frame_rb - base_rb)
        raw_deviating = (
            raw_luma_delta >= self.luma_delta_threshold
            or raw_spread_delta >= self.spread_delta_threshold
            or raw_color_shift >= self.color_temp_threshold
        )

        is_deviating = raw_deviating and (
            luma_delta >= self.luma_delta_threshold
            or spread_delta >= self.spread_delta_threshold
            or color_shift >= self.color_temp_threshold
        )

        # Hysteresis band for clearing an active warning
        is_recovered = (
            luma_delta < self.luma_delta_threshold * 0.7
            and spread_delta < self.spread_delta_threshold * 0.7
            and color_shift < self.color_temp_threshold * 0.7
        )

        if is_deviating:
            self._deviating_streak += 1
            self._recovery_streak = 0
            if self._deviating_streak >= self.confirm_frames:
                self._warning_active = True
        else:
            self._deviating_streak = 0
            if self._warning_active and is_recovered:
                self._recovery_streak += 1
                if self._recovery_streak >= self.confirm_frames:
                    self._warning_active = False
                    self._recovery_streak = 0
            else:
                self._recovery_streak = 0

        return self.get_status()
