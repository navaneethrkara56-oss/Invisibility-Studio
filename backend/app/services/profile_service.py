"""Colour profile estimation, mask preview, studio application, and local persistence."""

from __future__ import annotations

import json
import logging
import os
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal, Optional

import cv2
import numpy as np

from app.cv.color_detector import ColorDetectionConfig, ColorDetector, HSVRange
from app.cv.lighting_monitor import LightingBaseline, compute_lighting_baseline
from app.cv.mask_processor import (
    MaskProcessor,
    MaskRefinementConfig,
    render_detection_overlay,
)
from app.cv.profile_estimator import SampleRegion, estimate_hsv_profile
from app.services.camera_service import camera_service
from app.services.photo_service import _encode_preview_jpeg, photo_service
from app.services.processing_service import processing_service
from app.services.video_service import video_service

logger = logging.getLogger("invisibility_studio.profiles")

SCHEMA_VERSION = 2
StudioName = Literal["live", "photo", "video"]
VALID_STUDIOS: tuple[str, ...] = ("live", "photo", "video")


def _default_storage_path() -> Path:
    env_dir = os.environ.get("INVISIBILITY_PROFILE_DIR")
    if env_dir:
        return Path(env_dir) / "colour_profiles.json"
    return Path(__file__).resolve().parents[2] / "data" / "colour_profiles.json"


class ProfileService:
    """Manages assisted cloak profile generation and local JSON persistence."""

    def __init__(self, storage_path: Optional[Path] = None) -> None:
        self._lock = threading.RLock()
        self._storage_path = storage_path or _default_storage_path()
        self._detector = ColorDetector()
        self._mask_processor = MaskProcessor()
        self._frozen_frames: dict[str, np.ndarray] = {}
        self._profiles: list[dict] = []
        self._load_from_disk()

    def _load_from_disk(self) -> None:
        with self._lock:
            if not self._storage_path.exists():
                self._profiles = []
                return
            try:
                raw = json.loads(self._storage_path.read_text(encoding="utf-8"))
                version = raw.get("schema_version", 1)
                if not isinstance(version, int) or version > SCHEMA_VERSION:
                    logger.warning(
                        "Unsupported profile schema version %s; starting empty.",
                        version,
                    )
                    self._profiles = []
                    return
                loaded: list[dict] = []
                for item in raw.get("profiles", []):
                    validated = self._validate_profile_record(item)
                    loaded.append(validated)
                self._profiles = loaded
            except Exception as exc:
                logger.warning("Failed to load saved colour profiles: %s", exc)
                self._profiles = []

    def _save_to_disk_locked(self) -> None:
        self._storage_path.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            "schema_version": SCHEMA_VERSION,
            "profiles": self._profiles,
        }
        tmp_path = self._storage_path.with_suffix(".tmp")
        tmp_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        tmp_path.replace(self._storage_path)

    @staticmethod
    def _validate_profile_record(record: dict) -> dict:
        name = str(record.get("name", "")).strip()
        if not name:
            raise ValueError("Profile name cannot be empty.")

        raw_ranges = record.get("ranges", [])
        if not raw_ranges:
            raise ValueError("Profile must include at least one HSV range.")
        ranges = [HSVRange(**r).to_dict() for r in raw_ranges]

        det_cfg = ColorDetectionConfig(
            preset="custom",
            ranges=[HSVRange(**r) for r in ranges],
            sensitivity=int(record.get("sensitivity", 50)),
        )
        ref_cfg = MaskRefinementConfig(
            noise_removal=int(record.get("noise_removal", 2)),
            kernel_size=int(record.get("kernel_size", 5)),
            edge_feather=int(record.get("edge_feather", 0)),
            min_component_area=int(record.get("min_component_area", 150)),
            min_area_ratio_percent=float(record.get("min_area_ratio_percent", 0.0)),
            spatial_filtering_enabled=bool(
                record.get("spatial_filtering_enabled", True)
            ),
        )

        raw_baseline = record.get("lighting_baseline")
        lighting_baseline = (
            LightingBaseline.from_dict(raw_baseline).to_dict()
            if isinstance(raw_baseline, dict)
            else None
        )

        now_iso = datetime.now(timezone.utc).isoformat()
        return {
            "id": str(record.get("id") or uuid.uuid4().hex[:12]),
            "name": name,
            "schema_version": SCHEMA_VERSION,
            "ranges": [r.to_dict() for r in det_cfg.ranges],
            "sensitivity": det_cfg.sensitivity,
            "noise_removal": ref_cfg.noise_removal,
            "kernel_size": ref_cfg.kernel_size,
            "edge_feather": ref_cfg.edge_feather,
            "min_component_area": ref_cfg.min_component_area,
            "min_area_ratio_percent": ref_cfg.min_area_ratio_percent,
            "spatial_filtering_enabled": ref_cfg.spatial_filtering_enabled,
            "lighting_baseline": lighting_baseline,
            "created_at": str(record.get("created_at") or now_iso),
            "updated_at": str(record.get("updated_at") or now_iso),
        }

    def freeze_studio_frame(
        self, studio: str, frame_index: Optional[int] = None
    ) -> dict:
        """Freeze a representative frame from the requested studio for sampling."""
        if studio not in VALID_STUDIOS:
            raise ValueError(f"Unsupported studio: {studio}")

        if studio == "live":
            if not camera_service.get_status().running:
                raise RuntimeError("Start the camera preview before Assisted Detection.")
            latest = camera_service.get_latest_frame(last_frame_id=0)
            if latest is None:
                raise RuntimeError("No live camera frame available to sample.")
            frame = latest[1].copy()
        elif studio == "photo":
            with photo_service._lock:
                if photo_service._fg_bgr is None:
                    raise RuntimeError("Import or capture a foreground photo first.")
                frame = photo_service._fg_bgr.copy()
        else:
            with video_service._lock:
                if video_service._video_path is None or video_service._video_meta is None:
                    raise RuntimeError("Import or record a foreground video first.")
                v_path = video_service._video_path
                max_idx = max(0, video_service._video_meta["frame_count"] - 1)
            idx = max(0, min(frame_index or 0, max_idx))
            frame = video_service._read_video_frame(v_path, idx).copy()

        with self._lock:
            self._frozen_frames[studio] = frame

        h, w = frame.shape[:2]
        return {"studio": studio, "width": int(w), "height": int(h)}

    def get_frozen_frame_jpeg(self, studio: str) -> bytes:
        with self._lock:
            frame = self._frozen_frames.get(studio)
            if frame is None:
                raise FileNotFoundError(f"No frozen frame available for {studio} studio.")
            return _encode_preview_jpeg(frame)

    def clear_frozen_frame(self, studio: str) -> None:
        with self._lock:
            self._frozen_frames.pop(studio, None)

    def estimate_from_frozen(
        self, studio: str, regions: list[dict]
    ) -> dict:
        """Generate an unsaved HSV colour profile from the studio's frozen frame."""
        with self._lock:
            frame = self._frozen_frames.get(studio)
        if frame is None:
            raise RuntimeError(f"No frozen frame available for {studio} studio.")

        parsed_regions = [
            SampleRegion(
                x=int(r["x"]),
                y=int(r["y"]),
                width=int(r["width"]),
                height=int(r["height"]),
            )
            for r in regions
        ]
        result = estimate_hsv_profile(frame, parsed_regions)
        baseline = compute_lighting_baseline(frame, exclude_regions=parsed_regions)
        return {
            "saved": False,
            "studio": studio,
            "noise_removal": 2,
            "kernel_size": 5,
            "edge_feather": 0,
            "min_component_area": 150,
            "min_area_ratio_percent": 0.0,
            "spatial_filtering_enabled": True,
            "lighting_baseline": baseline.to_dict(),
            **result,
        }

    def preview_mask_on_frozen(
        self,
        *,
        studio: str,
        ranges: list[dict],
        sensitivity: int = 50,
        noise_removal: int = 2,
        kernel_size: int = 5,
        edge_feather: int = 0,
        min_component_area: int = 150,
        min_area_ratio_percent: float = 0.0,
        spatial_filtering_enabled: bool = True,
        mode: str = "overlay",
    ) -> bytes:
        """Render mask or detection overlay on the frozen frame without re-sampling."""
        with self._lock:
            frame = self._frozen_frames.get(studio)
        if frame is None:
            raise RuntimeError(f"No frozen frame available for {studio} studio.")

        det_cfg = ColorDetectionConfig(
            preset="custom",
            ranges=[HSVRange(**r) for r in ranges],
            sensitivity=sensitivity,
        )
        ref_cfg = MaskRefinementConfig(
            noise_removal=noise_removal,
            kernel_size=kernel_size,
            edge_feather=edge_feather,
            min_component_area=min_component_area,
            min_area_ratio_percent=min_area_ratio_percent,
            spatial_filtering_enabled=spatial_filtering_enabled,
        )

        raw_mask = self._detector.detect(frame, det_cfg)
        refined_mask, secondary_mask, _ = self._mask_processor.refine_with_analysis(
            raw_mask, ref_cfg
        )

        if mode == "mask":
            output = cv2.cvtColor(refined_mask, cv2.COLOR_GRAY2BGR)
        else:
            output = render_detection_overlay(frame, refined_mask, secondary_mask)
        return _encode_preview_jpeg(output)

    def apply_to_studio(
        self,
        *,
        studio: str,
        ranges: list[dict],
        sensitivity: int = 50,
        noise_removal: Optional[int] = None,
        kernel_size: Optional[int] = None,
        edge_feather: Optional[int] = None,
        min_component_area: Optional[int] = None,
        min_area_ratio_percent: Optional[float] = None,
        spatial_filtering_enabled: Optional[bool] = None,
        lighting_baseline: Optional[dict] = None,
    ) -> dict:
        """Apply a profile configuration to the active studio without saving it."""
        if studio not in VALID_STUDIOS:
            raise ValueError(f"Unsupported studio: {studio}")

        parsed_baseline = (
            LightingBaseline.from_dict(lighting_baseline)
            if isinstance(lighting_baseline, dict)
            else None
        )

        if studio == "live":
            processing_service.set_lighting_baseline(parsed_baseline)
            return processing_service.update_config(
                preset="custom",
                ranges=ranges,
                sensitivity=sensitivity,
                noise_removal=noise_removal,
                kernel_size=kernel_size,
                edge_feather=edge_feather,
                min_component_area=min_component_area,
                min_area_ratio_percent=min_area_ratio_percent,
                spatial_filtering_enabled=spatial_filtering_enabled,
            )
        if studio == "photo":
            return photo_service.update_config(
                preset="custom",
                ranges=ranges,
                sensitivity=sensitivity,
                noise_removal=noise_removal,
                kernel_size=kernel_size,
                edge_feather=edge_feather,
                min_component_area=min_component_area,
                min_area_ratio_percent=min_area_ratio_percent,
                spatial_filtering_enabled=spatial_filtering_enabled,
            )
        video_service.set_lighting_baseline(parsed_baseline)
        return video_service.update_config(
            preset="custom",
            ranges=ranges,
            sensitivity=sensitivity,
            noise_removal=noise_removal,
            kernel_size=kernel_size,
            edge_feather=edge_feather,
            min_component_area=min_component_area,
            min_area_ratio_percent=min_area_ratio_percent,
            spatial_filtering_enabled=spatial_filtering_enabled,
        )

    def list_profiles(self) -> list[dict]:
        with self._lock:
            return [dict(p) for p in self._profiles]

    def get_profile(self, profile_id: str) -> dict:
        with self._lock:
            for p in self._profiles:
                if p["id"] == profile_id:
                    return dict(p)
        raise FileNotFoundError(f"Colour profile '{profile_id}' not found.")

    def save_profile(
        self,
        *,
        name: str,
        ranges: list[dict],
        sensitivity: int = 50,
        noise_removal: int = 2,
        kernel_size: int = 5,
        edge_feather: int = 0,
        min_component_area: int = 150,
        min_area_ratio_percent: float = 0.0,
        spatial_filtering_enabled: bool = True,
        lighting_baseline: Optional[dict] = None,
        overwrite: bool = False,
    ) -> dict:
        clean_name = name.strip()
        now_iso = datetime.now(timezone.utc).isoformat()
        record = self._validate_profile_record(
            {
                "name": clean_name,
                "ranges": ranges,
                "sensitivity": sensitivity,
                "noise_removal": noise_removal,
                "kernel_size": kernel_size,
                "edge_feather": edge_feather,
                "min_component_area": min_component_area,
                "min_area_ratio_percent": min_area_ratio_percent,
                "spatial_filtering_enabled": spatial_filtering_enabled,
                "lighting_baseline": lighting_baseline,
                "created_at": now_iso,
                "updated_at": now_iso,
            }
        )

        with self._lock:
            existing_idx = next(
                (
                    i
                    for i, p in enumerate(self._profiles)
                    if p["name"].lower() == clean_name.lower()
                ),
                None,
            )
            if existing_idx is not None:
                if not overwrite:
                    raise FileExistsError(
                        f"A profile named '{self._profiles[existing_idx]['name']}' already exists."
                    )
                record["id"] = self._profiles[existing_idx]["id"]
                record["created_at"] = self._profiles[existing_idx]["created_at"]
                self._profiles[existing_idx] = record
            else:
                self._profiles.append(record)

            self._save_to_disk_locked()
            return dict(record)

    def update_profile(
        self,
        profile_id: str,
        *,
        name: Optional[str] = None,
        ranges: Optional[list[dict]] = None,
        sensitivity: Optional[int] = None,
        noise_removal: Optional[int] = None,
        kernel_size: Optional[int] = None,
        edge_feather: Optional[int] = None,
    ) -> dict:
        with self._lock:
            idx = next(
                (i for i, p in enumerate(self._profiles) if p["id"] == profile_id),
                None,
            )
            if idx is None:
                raise FileNotFoundError(f"Colour profile '{profile_id}' not found.")

            current = dict(self._profiles[idx])
            if name is not None:
                clean_name = name.strip()
                conflict = any(
                    i != idx and p["name"].lower() == clean_name.lower()
                    for i, p in enumerate(self._profiles)
                )
                if conflict:
                    raise FileExistsError(
                        f"Another profile named '{clean_name}' already exists."
                    )
                current["name"] = clean_name
            if ranges is not None:
                current["ranges"] = ranges
            if sensitivity is not None:
                current["sensitivity"] = sensitivity
            if noise_removal is not None:
                current["noise_removal"] = noise_removal
            if kernel_size is not None:
                current["kernel_size"] = kernel_size
            if edge_feather is not None:
                current["edge_feather"] = edge_feather
            current["updated_at"] = datetime.now(timezone.utc).isoformat()

            validated = self._validate_profile_record(current)
            self._profiles[idx] = validated
            self._save_to_disk_locked()
            return dict(validated)

    def delete_profile(self, profile_id: str) -> dict:
        with self._lock:
            idx = next(
                (i for i, p in enumerate(self._profiles) if p["id"] == profile_id),
                None,
            )
            if idx is None:
                raise FileNotFoundError(f"Colour profile '{profile_id}' not found.")
            removed = self._profiles.pop(idx)
            self._save_to_disk_locked()
            return {"deleted": True, "id": removed["id"]}


profile_service = ProfileService()
