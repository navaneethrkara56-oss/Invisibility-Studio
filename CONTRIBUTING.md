# Contributing to Invisibility Studio

Thank you for your interest in contributing to **Invisibility Studio**!

## Development Setup

1. **Prerequisites (Windows 10/11 64-bit)**:
   - Node.js 20+
   - Python 3.12+
   - FFmpeg (optional for dev; bundled automatically for release builds)
2. **Install dependencies**:
   ```powershell
   npm install
   python -m venv backend\.venv
   .\backend\.venv\Scripts\pip.exe install -r backend\requirements.txt -r backend\requirements-dev.txt
   ```
3. **Run in development mode**:
   ```powershell
   npm run dev
   ```

## Verification Before Submitting a PR

Run the backend test suite and TypeScript typecheck:

```powershell
npm run test:backend
npm run typecheck
```

## Architecture & Scope Guidelines

- **Electron (`electron/`)**: Desktop lifecycle, IPC bridge, and `PythonManager` sidecar supervisor. Preserve `scripts/launch-electron.cjs` for environments where `ELECTRON_RUN_AS_NODE=1` is set.
- **Frontend (`src/`)**: React, TypeScript, Tailwind CSS, and Zustand. Communicates with the local FastAPI backend over `127.0.0.1`.
- **Backend (`backend/`)**: FastAPI, OpenCV, and NumPy. `CameraService` (`backend/app/services/camera_service.py`) must remain the sole owner of `cv2.VideoCapture`. All computer-vision processing uses traditional HSV colour segmentation and morphological refinement (no AI/ML or cloud APIs).

## License

By contributing, you agree that your contributions will be licensed under the **GNU General Public License v3.0** (see [LICENSE](LICENSE)).
