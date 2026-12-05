"""Automated tests for Refinement 3: Persistent Application Settings."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.cv.color_detector import HSVRange
from app.services.processing_service import processing_service
from app.services.profile_service import ProfileService
from app.services.settings_service import SETTINGS_SCHEMA_VERSION, SettingsService
from main import app


def test_settings_defaults_persistence_and_validation(tmp_path: Path) -> None:
    path = tmp_path / "app_settings.json"
    svc = SettingsService(storage_path=path)

    defaults = svc.get_settings()
    assert defaults["schema_version"] == SETTINGS_SCHEMA_VERSION
    assert defaults["general"]["startup_workspace"] == "home"
    assert defaults["camera"]["preferred_width"] == 1280
    assert defaults["camera"]["preferred_fps"] == 30

    updated = svc.update_settings(
        {
            "general": {
                "startup_workspace": "live",
                "confirm_destructive_actions": False,
                "default_export_dir": "D:/Exports",
            },
            "camera": {
                "preferred_width": 640,
                "preferred_height": 480,
                "preferred_fps": 15,
            },
            "processing": {
                "default_min_component_area": 300,
                "lighting_luma_threshold": 30.0,
            },
        }
    )
    assert updated["general"]["startup_workspace"] == "live"
    assert updated["camera"]["preferred_width"] == 640

    # Survives service restart
    svc_restarted = SettingsService(storage_path=path)
    loaded = svc_restarted.get_settings()
    assert loaded["general"]["startup_workspace"] == "live"
    assert loaded["general"]["default_export_dir"] == "D:/Exports"
    assert loaded["camera"]["preferred_fps"] == 15
    assert loaded["processing"]["default_min_component_area"] == 300

    # Invalid settings rejected
    with pytest.raises(ValueError):
        svc.update_settings({"general": {"startup_workspace": "unknown"}})
    with pytest.raises(ValueError):
        svc.update_settings({"camera": {"preferred_width": 999, "preferred_height": 999}})

    # Corrupted file falls back safely to defaults
    path.write_text("{not-valid-json", encoding="utf-8")
    svc_corrupt = SettingsService(storage_path=path)
    assert svc_corrupt.get_settings()["general"]["startup_workspace"] == "home"


def test_reset_settings_preserves_saved_profiles(tmp_path: Path) -> None:
    settings_path = tmp_path / "app_settings.json"
    profiles_path = tmp_path / "colour_profiles.json"

    s_svc = SettingsService(storage_path=settings_path)
    p_svc = ProfileService(storage_path=profiles_path)

    p_svc.save_profile(
        name="Keep Me",
        ranges=[HSVRange(35, 85, 80, 255, 60, 255).to_dict()],
    )
    s_svc.update_settings({"general": {"startup_workspace": "video"}})
    assert s_svc.get_settings()["general"]["startup_workspace"] == "video"

    reset = s_svc.reset_defaults()
    assert reset["general"]["startup_workspace"] == "home"

    # Saved colour profiles must remain untouched
    p_reloaded = ProfileService(storage_path=profiles_path)
    assert len(p_reloaded.list_profiles()) == 1
    assert p_reloaded.list_profiles()[0]["name"] == "Keep Me"


def test_global_settings_update_does_not_overwrite_active_studio() -> None:
    processing_service.update_config(preset="blue", sensitivity=65)

    with TestClient(app) as client:
        r_get = client.get("/settings")
        assert r_get.status_code == 200

        r_patch = client.patch(
            "/settings",
            json={"detection": {"default_preset": "green", "default_sensitivity": 40}},
        )
        assert r_patch.status_code == 200

        # Active Live Studio session remains on 'blue' / 65%
        active = processing_service.get_state()
        assert active["detection"]["preset"] == "blue"
        assert active["detection"]["sensitivity"] == 65

        r_bad = client.patch(
            "/settings",
            json={"camera": {"preferred_fps": 120}},
        )
        assert r_bad.status_code == 400

        r_reset = client.post("/settings/reset")
        assert r_reset.status_code == 200
        assert r_reset.json()["detection"]["default_preset"] == "red"
