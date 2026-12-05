"""Bundled FFmpeg and FFprobe path resolution for dev and packaged builds."""

from __future__ import annotations

import os
import shutil
import sys
from pathlib import Path
from typing import Optional


def _resolve_binary(name: str) -> Optional[str]:
    exe_name = f"{name}.exe" if os.name == "nt" else name

    # 1. Explicit directory provided by Electron sidecar manager.
    env_dir = os.environ.get("INVISIBILITY_FFMPEG_DIR")
    if env_dir:
        candidate = Path(env_dir) / exe_name
        if candidate.is_file():
            return str(candidate)

    # 2. Sibling ffmpeg directory relative to frozen PyInstaller executable.
    if getattr(sys, "frozen", False):
        exe_dir = Path(sys.executable).resolve().parent
        for candidate in (
            exe_dir / exe_name,
            exe_dir / "ffmpeg" / exe_name,
            exe_dir.parent / "ffmpeg" / exe_name,
        ):
            if candidate.is_file():
                return str(candidate)

    # 3. Local workspace vendor/ffmpeg during development.
    repo_vendor = Path(__file__).resolve().parents[3] / "vendor" / "ffmpeg" / exe_name
    if repo_vendor.is_file():
        return str(repo_vendor)

    # 4. System PATH fallback.
    return shutil.which(name)


def resolve_ffmpeg_path() -> Optional[str]:
    """Return path to ffmpeg executable, preferring bundled binary over PATH."""
    return _resolve_binary("ffmpeg")


def resolve_ffprobe_path() -> Optional[str]:
    """Return path to ffprobe executable, preferring bundled binary over PATH."""
    return _resolve_binary("ffprobe")
