"""FastAPI + Uvicorn entrypoint for Invisibility Studio backend."""

from __future__ import annotations

import argparse
from contextlib import asynccontextmanager

import uvicorn
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.camera import router as camera_router
from app.api.capture import router as capture_router
from app.api.health import router as health_router
from app.api.photo import router as photo_router
from app.api.processing import router as processing_router
from app.api.profiles import router as profiles_router
from app.api.settings import router as settings_router
from app.api.video import router as video_router
from app.config import settings
from app.core.logger import setup_logging
from app.services.camera_service import camera_service
from app.services.capture_service import capture_service
from app.services.processing_service import processing_service
from app.services.video_service import video_service

logger = setup_logging(settings.log_level)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    logger.info(
        "Starting %s v%s on %s:%s",
        settings.app_name,
        settings.version,
        settings.host,
        settings.port,
    )
    yield
    logger.info("Shutting down %s; releasing camera and temp resources", settings.app_name)
    processing_service.cleanup()
    video_service.cleanup()
    capture_service.cleanup_all()
    camera_service.stop()


def create_app() -> FastAPI:
    app = FastAPI(
        title=settings.app_name,
        version=settings.version,
        lifespan=lifespan,
    )

    # Restricted local origins for Electron renderer and Vite dev server.
    app.add_middleware(
        CORSMiddleware,
        allow_origin_regex=r"^(http://(localhost|127\.0\.0\.1)(:\d+)?|null|file://.*)$",
        allow_credentials=False,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Content-Type"],
    )

    app.include_router(health_router)
    app.include_router(camera_router)
    app.include_router(capture_router)
    app.include_router(processing_router)
    app.include_router(profiles_router)
    app.include_router(photo_router)
    app.include_router(video_router)
    app.include_router(settings_router)
    return app


app = create_app()


def main() -> None:
    parser = argparse.ArgumentParser(description="Invisibility Studio Python Engine")
    parser.add_argument("--host", default=settings.host)
    parser.add_argument("--port", type=int, default=settings.port)
    args = parser.parse_args()

    uvicorn.run(
        app,
        host=args.host,
        port=args.port,
        log_level=settings.log_level.lower(),
    )


if __name__ == "__main__":
    main()
