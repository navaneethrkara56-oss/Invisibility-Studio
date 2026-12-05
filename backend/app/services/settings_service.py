"""Persistent application preferences service for Invisibility Studio."""

from __future__ import annotations

import json
import logging
import os
import threading
from pathlib import Path
from typing import Optional

from app.cv.color_detector import (
    VALID_PRESETS,
    ColorDetectionConfig,
    HSVRange,
    get_preset_ranges,
)
from app.cv.mask_processor import MaskRefinementConfig

logger = logging.getLogger("invisibility_studio.settings")

SETTINGS_SCHEMA_VERSION = 1
VALID_WORKSPACES: tuple[str, ...] = ("home", "live", "photo", "video")
VALID_RESOLUTIONS: tuple[tuple[int, int], ...] = (
    (640, 480),
    (1280, 720),
    (1920, 1080),
)
VALID_FPS: tuple[int, ...] = (15, 24, 30, 60)


def _default_settings_path() -> Path:
    env_dir = os.environ.get("INVISIBILITY_PROFILE_DIR")
    if env_dir:
        return Path(env_dir) / "app_settings.json"
    return Path(__file__).resolve().parents[2] / "data" / "app_settings.json"


def build_default_settings() -> dict:
    """Return validated factory-default application settings."""
    return {
        "schema_version": SETTINGS_SCHEMA_VERSION,
        "general": {
            "startup_workspace": "home",
            "confirm_destructive_actions": True,
            "default_export_dir": None,
        },
        "detection": {
            "default_preset": "red",
            "default_ranges": [r.to_dict() for r in get_preset_ranges("red")],
            "default_sensitivity": 50,
            "default_noise_removal": 2,
            "default_kernel_size": 5,
            "default_edge_feather": 0,
        },
        "camera": {
            "preferred_device_index": 0,
            "preferred_width": 1280,
            "preferred_height": 720,
            "preferred_fps": 30,
        },
        "processing": {
            "default_spatial_filtering_enabled": True,
            "default_min_component_area": 150,
            "default_min_area_ratio_percent": 0.0,
            "lighting_monitoring_enabled": True,
            "lighting_luma_threshold": 24.0,
            "lighting_confirm_frames": 5,
        },
        "appearance": {
            "theme": "dark",
        },
    }


def _validate_and_merge_settings(raw: dict) -> dict:
    """Validate and merge a partial/loaded settings dict onto factory defaults."""
    defaults = build_default_settings()

    general_in = raw.get("general", {}) if isinstance(raw.get("general"), dict) else {}
    workspace = str(
        general_in.get("startup_workspace", defaults["general"]["startup_workspace"])
    )
    if workspace not in VALID_WORKSPACES:
        raise ValueError(f"Unsupported startup workspace: {workspace}")
    export_dir_raw = general_in.get(
        "default_export_dir", defaults["general"]["default_export_dir"]
    )
    export_dir = str(export_dir_raw).strip() if export_dir_raw else None

    det_in = raw.get("detection", {}) if isinstance(raw.get("detection"), dict) else {}
    preset = str(det_in.get("default_preset", defaults["detection"]["default_preset"]))
    if preset not in VALID_PRESETS:
        raise ValueError(f"Unsupported default preset: {preset}")

    raw_ranges = det_in.get("default_ranges")
    if isinstance(raw_ranges, list) and len(raw_ranges) > 0:
        ranges = [HSVRange(**r) for r in raw_ranges]
    else:
        ranges = get_preset_ranges(preset)

    det_cfg = ColorDetectionConfig(
        preset=preset,
        ranges=ranges,
        sensitivity=int(
            det_in.get("default_sensitivity", defaults["detection"]["default_sensitivity"])
        ),
    )

    proc_in = raw.get("processing", {}) if isinstance(raw.get("processing"), dict) else {}
    ref_cfg = MaskRefinementConfig(
        noise_removal=int(
            proc_in.get(
                "default_noise_removal",
                det_in.get("default_noise_removal", defaults["detection"]["default_noise_removal"]),
            )
        ),
        kernel_size=int(
            det_in.get("default_kernel_size", defaults["detection"]["default_kernel_size"])
        ),
        edge_feather=int(
            det_in.get("default_edge_feather", defaults["detection"]["default_edge_feather"])
        ),
        min_component_area=int(
            proc_in.get(
                "default_min_component_area",
                defaults["processing"]["default_min_component_area"],
            )
        ),
        min_area_ratio_percent=float(
            proc_in.get(
                "default_min_area_ratio_percent",
                defaults["processing"]["default_min_area_ratio_percent"],
            )
        ),
        spatial_filtering_enabled=bool(
            proc_in.get(
                "default_spatial_filtering_enabled",
                defaults["processing"]["default_spatial_filtering_enabled"],
            )
        ),
    )

    cam_in = raw.get("camera", {}) if isinstance(raw.get("camera"), dict) else {}
    pref_idx = int(
        cam_in.get("preferred_device_index", defaults["camera"]["preferred_device_index"])
    )
    if not (0 <= pref_idx <= 16):
        raise ValueError("preferred_device_index must be between 0 and 16.")
    pref_w = int(cam_in.get("preferred_width", defaults["camera"]["preferred_width"]))
    pref_h = int(cam_in.get("preferred_height", defaults["camera"]["preferred_height"]))
    if (pref_w, pref_h) not in VALID_RESOLUTIONS:
        raise ValueError(f"Unsupported preferred resolution: {pref_w}x{pref_h}")
    pref_fps = int(cam_in.get("preferred_fps", defaults["camera"]["preferred_fps"]))
    if pref_fps not in VALID_FPS:
        raise ValueError(f"Unsupported preferred FPS: {pref_fps}")

    luma_thresh = float(
        proc_in.get(
            "lighting_luma_threshold",
            defaults["processing"]["lighting_luma_threshold"],
        )
    )
    if not (10.0 <= luma_thresh <= 60.0):
        raise ValueError("lighting_luma_threshold must be between 10.0 and 60.0.")
    confirm_frames = int(
        proc_in.get(
            "lighting_confirm_frames",
            defaults["processing"]["lighting_confirm_frames"],
        )
    )
    if not (2 <= confirm_frames <= 15):
        raise ValueError("lighting_confirm_frames must be between 2 and 15.")

    app_in = raw.get("appearance", {}) if isinstance(raw.get("appearance"), dict) else {}
    theme = str(app_in.get("theme", defaults["appearance"]["theme"]))
    if theme != "dark":
        raise ValueError("Only 'dark' appearance is currently supported.")

    return {
        "schema_version": SETTINGS_SCHEMA_VERSION,
        "general": {
            "startup_workspace": workspace,
            "confirm_destructive_actions": bool(
                general_in.get(
                    "confirm_destructive_actions",
                    defaults["general"]["confirm_destructive_actions"],
                )
            ),
            "default_export_dir": export_dir,
        },
        "detection": {
            "default_preset": det_cfg.preset,
            "default_ranges": [r.to_dict() for r in det_cfg.ranges],
            "default_sensitivity": det_cfg.sensitivity,
            "default_noise_removal": ref_cfg.noise_removal,
            "default_kernel_size": ref_cfg.kernel_size,
            "default_edge_feather": ref_cfg.edge_feather,
        },
        "camera": {
            "preferred_device_index": pref_idx,
            "preferred_width": pref_w,
            "preferred_height": pref_h,
            "preferred_fps": pref_fps,
        },
        "processing": {
            "default_spatial_filtering_enabled": ref_cfg.spatial_filtering_enabled,
            "default_min_component_area": ref_cfg.min_component_area,
            "default_min_area_ratio_percent": ref_cfg.min_area_ratio_percent,
            "lighting_monitoring_enabled": bool(
                proc_in.get(
                    "lighting_monitoring_enabled",
                    defaults["processing"]["lighting_monitoring_enabled"],
                )
            ),
            "lighting_luma_threshold": luma_thresh,
            "lighting_confirm_frames": confirm_frames,
        },
        "appearance": {
            "theme": theme,
        },
    }


class SettingsService:
    """Manages persistent application preferences independently of colour profiles."""

    def __init__(self, storage_path: Optional[Path] = None) -> None:
        self._lock = threading.RLock()
        self._storage_path = storage_path or _default_settings_path()
        self._settings = build_default_settings()
        self._load_from_disk()

    def _load_from_disk(self) -> None:
        with self._lock:
            if not self._storage_path.exists():
                self._settings = build_default_settings()
                return
            try:
                raw = json.loads(self._storage_path.read_text(encoding="utf-8"))
                self._settings = _validate_and_merge_settings(raw)
            except Exception as exc:
                logger.warning("Invalid settings file; using defaults: %s", exc)
                self._settings = build_default_settings()

    def _save_to_disk_locked(self) -> None:
        self._storage_path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self._storage_path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self._settings, indent=2), encoding="utf-8")
        tmp.replace(self._storage_path)

    def get_settings(self) -> dict:
        with self._lock:
            return json.loads(json.dumps(self._settings))

    def update_settings(self, patch: dict) -> dict:
        with self._lock:
            merged = json.loads(json.dumps(self._settings))
            for section in ("general", "detection", "camera", "processing", "appearance"):
                if section in patch and isinstance(patch[section], dict):
                    merged[section].update(patch[section])
                    if (
                        section == "detection"
                        and "default_preset" in patch["detection"]
                        and "default_ranges" not in patch["detection"]
                    ):
                        merged["detection"]["default_ranges"] = [
                            r.to_dict()
                            for r in get_preset_ranges(
                                patch["detection"]["default_preset"]
                            )
                        ]
            validated = _validate_and_merge_settings(merged)
            self._settings = validated
            self._save_to_disk_locked()
            return self.get_settings()

    def reset_defaults(self) -> dict:
        """Restore factory-default settings without touching saved colour profiles."""
        with self._lock:
            self._settings = build_default_settings()
            self._save_to_disk_locked()
            return self.get_settings()


settings_service = SettingsService()
