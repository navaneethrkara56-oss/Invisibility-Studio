"""Background compositing module using deterministic NumPy/OpenCV blending.

Replaces detected cloak pixels (white in mask) with corresponding pixels from
the clean background reference while preserving all other pixels from the
current frame. Never mutates input arrays or resizes mismatched frames.
"""

from __future__ import annotations

import numpy as np


class BackgroundCompositor:
    """Stateless background replacement compositor reusable across all studios."""

    def composite(
        self,
        frame_bgr: np.ndarray,
        mask: np.ndarray,
        background_bgr: np.ndarray,
    ) -> np.ndarray:
        """Composite background_bgr into frame_bgr wherever mask > 0.

        Formula: Output = alpha * Background + (1 - alpha) * CurrentFrame
        where alpha = mask / 255.0.
        """
        if frame_bgr is None or frame_bgr.ndim != 3 or frame_bgr.shape[2] != 3:
            raise ValueError("Current frame must be a 3-channel BGR image.")
        if (
            background_bgr is None
            or background_bgr.ndim != 3
            or background_bgr.shape[2] != 3
        ):
            raise ValueError("Background reference must be a 3-channel BGR image.")
        if mask is None or mask.ndim != 2:
            raise ValueError("Cloak mask must be a 2D single-channel image.")

        if frame_bgr.shape != background_bgr.shape:
            raise ValueError(
                f"Dimension mismatch: frame is {frame_bgr.shape[1]}x{frame_bgr.shape[0]} "
                f"but background is {background_bgr.shape[1]}x{background_bgr.shape[0]}."
            )
        if mask.shape != frame_bgr.shape[:2]:
            raise ValueError(
                f"Mask dimensions {mask.shape[1]}x{mask.shape[0]} do not match "
                f"frame dimensions {frame_bgr.shape[1]}x{frame_bgr.shape[0]}."
            )

        # Fast exact replacement when mask is strictly binary (0 or 255).
        if np.all((mask == 0) | (mask == 255)):
            output = frame_bgr.copy()
            cloak_region = mask == 255
            output[cloak_region] = background_bgr[cloak_region]
            return output

        # Smooth alpha blending for feathered/partial masks.
        alpha = mask.astype(np.float32) * (1.0 / 255.0)
        alpha_3 = alpha[:, :, np.newaxis]
        blended = (
            background_bgr.astype(np.float32) * alpha_3
            + frame_bgr.astype(np.float32) * (1.0 - alpha_3)
        )
        return np.clip(blended, 0, 255).astype(np.uint8)
