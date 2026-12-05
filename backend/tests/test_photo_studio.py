"""Automated tests for Photo Studio service and FastAPI endpoints."""

from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.services.photo_service import PhotoService
from main import app


def _write_test_image(path: Path, width: int, height: int, bgr: tuple[int, int, int]) -> None:
    img = np.full((height, width, 3), bgr, dtype=np.uint8)
    assert cv2.imwrite(str(path), img)


def test_photo_import_formats_and_validation(tmp_path: Path) -> None:
    service = PhotoService()

    # Unsupported extension
    txt_file = tmp_path / "notes.txt"
    txt_file.write_text("not an image", encoding="utf-8")
    with pytest.raises(ValueError, match="Unsupported image format"):
        service.load_foreground(str(txt_file))

    # Corrupted image with valid extension
    bad_png = tmp_path / "corrupt.png"
    bad_png.write_bytes(b"not-a-valid-png-payload")
    with pytest.raises(ValueError, match="Unable to decode"):
        service.load_foreground(str(bad_png))

    # Missing file
    with pytest.raises(FileNotFoundError):
        service.load_background(str(tmp_path / "missing.png"))

    # Supported formats: PNG, JPG, BMP, WebP
    for ext in ("png", "jpg", "bmp", "webp"):
        p = tmp_path / f"sample.{ext}"
        _write_test_image(p, 80, 60, (20, 40, 200))
        state = service.load_foreground(str(p))
        assert state["foreground"]["width"] == 80
        assert state["foreground"]["height"] == 60


def test_photo_dimension_mismatch_blocked(tmp_path: Path) -> None:
    service = PhotoService()
    fg_path = tmp_path / "fg.png"
    bg_path = tmp_path / "bg.png"
    _write_test_image(fg_path, 120, 90, (0, 0, 220))
    _write_test_image(bg_path, 160, 90, (200, 100, 20))

    service.load_foreground(str(fg_path))
    state = service.load_background(str(bg_path))

    assert state["dimensions_match"] is False
    assert state["can_process"] is False
    assert "Dimension mismatch" in state["dimension_error"]

    with pytest.raises(ValueError, match="Dimension mismatch"):
        service.process()


@pytest.mark.parametrize(
    ("preset", "cloak_bgr"),
    [
        ("red", (0, 0, 220)),
        ("green", (0, 200, 0)),
        ("blue", (220, 0, 0)),
        ("yellow", (0, 220, 220)),
        ("magenta", (210, 0, 210)),
        ("cyan", (210, 210, 0)),
    ],
)
def test_photo_compositing_all_presets_and_export(
    tmp_path: Path, preset: str, cloak_bgr: tuple[int, int, int]
) -> None:
    service = PhotoService()
    fg_path = tmp_path / "fg.png"
    bg_path = tmp_path / "bg.png"

    fg = np.full((100, 120, 3), (35, 35, 35), dtype=np.uint8)
    fg[25:75, 30:90] = cloak_bgr
    bg = np.full((100, 120, 3), (180, 140, 60), dtype=np.uint8)

    assert cv2.imwrite(str(fg_path), fg)
    assert cv2.imwrite(str(bg_path), bg)
    fg_bytes_before = fg_path.read_bytes()
    bg_bytes_before = bg_path.read_bytes()

    service.load_foreground(str(fg_path))
    service.load_background(str(bg_path))
    service.update_config(preset=preset)
    state = service.process()

    assert state["can_process"] is True
    assert state["has_result"] is True
    assert state["status"]["cloak_detected"] is True

    out_png = tmp_path / f"out_{preset}.png"
    exp = service.export(str(out_png), fmt="png")
    assert exp["width"] == 120
    assert exp["height"] == 100
    assert out_png.exists()

    exported_img = cv2.imread(str(out_png), cv2.IMREAD_COLOR)
    assert exported_img is not None
    assert exported_img.shape == (100, 120, 3)
    # White mask area replaced with clean background
    assert np.array_equal(exported_img[50, 60], bg[50, 60])
    # Black mask area preserved from foreground
    assert np.array_equal(exported_img[5, 5], fg[5, 5])

    # Source files must never be modified
    assert fg_path.read_bytes() == fg_bytes_before
    assert bg_path.read_bytes() == bg_bytes_before


def test_photo_feathered_mask_and_jpeg_export_and_overwrite_guard(tmp_path: Path) -> None:
    service = PhotoService()
    fg_path = tmp_path / "fg.png"
    bg_path = tmp_path / "bg.png"

    fg = np.full((80, 80, 3), (20, 20, 20), dtype=np.uint8)
    fg[20:60, 20:60] = (0, 200, 0)
    bg = np.full((80, 80, 3), (200, 120, 40), dtype=np.uint8)
    assert cv2.imwrite(str(fg_path), fg)
    assert cv2.imwrite(str(bg_path), bg)

    service.load_foreground(str(fg_path))
    service.load_background(str(bg_path))
    service.update_config(preset="green", edge_feather=3)
    service.process()

    # Overwriting source images must be blocked
    with pytest.raises(ValueError, match="Cannot overwrite"):
        service.export(str(fg_path), fmt="png")
    with pytest.raises(ValueError, match="Cannot overwrite"):
        service.export(str(bg_path), fmt="png")

    out_jpg = tmp_path / "result.jpg"
    exp_jpg = service.export(str(out_jpg), fmt="jpeg", quality=92)
    assert exp_jpg["format"] == "jpeg"
    assert exp_jpg["width"] == 80
    assert exp_jpg["height"] == 80
    assert out_jpg.exists()


def test_photo_api_endpoints_and_preview_modes(tmp_path: Path) -> None:
    fg_path = tmp_path / "api_fg.png"
    bg_path = tmp_path / "api_bg.png"
    out_path = tmp_path / "api_out.png"

    fg = np.full((90, 110, 3), (25, 25, 25), dtype=np.uint8)
    fg[20:70, 30:80] = (0, 0, 220)
    bg = np.full((90, 110, 3), (150, 170, 50), dtype=np.uint8)
    assert cv2.imwrite(str(fg_path), fg)
    assert cv2.imwrite(str(bg_path), bg)

    with TestClient(app) as client:
        r1 = client.post("/photo/import/foreground", json={"file_path": str(fg_path)})
        assert r1.status_code == 200
        r2 = client.post("/photo/import/background", json={"file_path": str(bg_path)})
        assert r2.status_code == 200
        assert r2.json()["can_process"] is True

        r_proc = client.post("/photo/process")
        assert r_proc.status_code == 200
        assert r_proc.json()["has_result"] is True

        for mode in ("original", "mask", "overlay", "invisibility"):
            r_prev = client.get(f"/photo/preview/result?mode={mode}")
            assert r_prev.status_code == 200
            assert r_prev.headers["content-type"] == "image/jpeg"
            assert len(r_prev.content) > 0

        r_exp = client.post(
            "/photo/export",
            json={"output_path": str(out_path), "format": "png"},
        )
        assert r_exp.status_code == 200
        assert r_exp.json()["width"] == 110
        assert r_exp.json()["height"] == 90
        assert out_path.exists()
