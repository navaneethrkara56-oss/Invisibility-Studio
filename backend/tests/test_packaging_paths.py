"""Tests for bundled FFmpeg/FFprobe path resolution without PATH."""

from __future__ import annotations

from pathlib import Path

from app.core.media_tools import resolve_ffmpeg_path, resolve_ffprobe_path


def test_resolve_ffmpeg_and_ffprobe_from_env_dir_without_path(
    monkeypatch, tmp_path: Path
) -> None:
    ff_dir = tmp_path / "ffmpeg_bundle"
    ff_dir.mkdir(parents=True, exist_ok=True)
    fake_ffmpeg = ff_dir / "ffmpeg.exe"
    fake_ffprobe = ff_dir / "ffprobe.exe"
    fake_ffmpeg.write_bytes(b"stub")
    fake_ffprobe.write_bytes(b"stub")

    monkeypatch.setenv("PATH", "")
    monkeypatch.setenv("INVISIBILITY_FFMPEG_DIR", str(ff_dir))

    assert resolve_ffmpeg_path() == str(fake_ffmpeg)
    assert resolve_ffprobe_path() == str(fake_ffprobe)
