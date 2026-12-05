# Architecture Overview

Invisibility Studio separates desktop lifecycle, user interface, and computer-vision processing into three strictly isolated layers.

## Layer Responsibilities

1. **Desktop Shell (`electron/`)**
   - `electron/main.ts`: Manages the `BrowserWindow` lifecycle, enforces security settings (`contextIsolation: true`, `nodeIntegration: false`), and binds IPC handlers.
   - `electron/preload.ts`: Exposes a narrow `window.electronAPI` bridge via `contextBridge`. No arbitrary shell or Python execution is exposed to the renderer.
   - `electron/pythonManager.ts`: Spawns and supervises the Python FastAPI/Uvicorn sidecar on `127.0.0.1` (default port `8765`, auto-incrementing if occupied) — using `backend/.venv` in development and `resources/backend/invisibility-engine.exe` (PyInstaller) with bundled `resources/ffmpeg/` in packaged builds — streams stdout/stderr logs, polls `/health`, and cleanly terminates the process tree on stop/quit.

2. **Frontend UI (`src/`)**
   - React + TypeScript + Vite + Tailwind CSS + Zustand.
   - Communicates with Electron IPC for sidecar lifecycle control and with the local FastAPI server over HTTP/WebSocket (`127.0.0.1`) for camera status and live JPEG frames.
   - Never opens the webcam directly.

3. **Computer-Vision Engine (`backend/`)**
   - Python + FastAPI + Uvicorn + OpenCV + NumPy.
   - `backend/app/services/camera_service.py`: Sole owner of `cv2.VideoCapture`. Probes local camera indices safely and streams JPEG frames over `/camera/ws/preview`.
   - `backend/app/api/health.py`: Exposes `/health` and `/status`.
   - `backend/app/api/camera.py`: Exposes `/camera/devices`, `/camera/status`, `/camera/start`, `/camera/stop`, and `/camera/ws/preview`.

## Computer-Vision Constraints

- Traditional HSV colour-based segmentation (`cv2.cvtColor`, `cv2.inRange`, morphological refinement, and background compositing) only.
- No AI/ML models, no cloud APIs, and no camera tracking/homography.
- All processing runs locally and offline.
