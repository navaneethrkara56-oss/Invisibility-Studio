"""Application configuration for the Invisibility Studio backend."""

from __future__ import annotations

import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    app_name: str = "Invisibility Studio Engine"
    version: str = "0.1.0"
    host: str = os.environ.get("INVISIBILITY_BACKEND_HOST", "127.0.0.1")
    port: int = int(os.environ.get("INVISIBILITY_BACKEND_PORT", "8765"))
    log_level: str = os.environ.get("INVISIBILITY_LOG_LEVEL", "INFO")


settings = Settings()
