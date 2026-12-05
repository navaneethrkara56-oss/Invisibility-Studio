# Invisibility Studio

**An open-source, offline Windows application that creates a real-time invisibility cloak effect using colour-based computer vision and OpenCV. Supports live webcam, photo and video processing.**

> **Offline & Self-Contained:** Packaged Windows releases bundle the Python computer-vision engine and FFmpeg/FFprobe. Regular users do **not** need to install Python, Node.js, or FFmpeg separately.

> **Static Camera Requirement:** Keep your camera completely stationary after capturing the background. Camera movement can cause incorrect background replacement. Recalibrate if the camera position changes.

---

## Features

- **Live Studio:** Real-time webcam preview, multi-frame median background calibration with stability validation, 4 preview modes (`Original`, `Cloak Mask`, `Detection Overlay`, `Invisibility Effect`), and optional processed-only MP4 recording.
- **Photo Studio:** Import (`JPG`, `JPEG`, `PNG`, `BMP`, `WebP`) or webcam-capture foreground and clean-background photographs, inspect masks/overlays, and export final composited PNG or JPEG images at original resolution.
- **Video Studio:** Import (`MP4`, `MOV`, `AVI`, `MKV`, `WebM`) or webcam-record foreground videos paired with a static clean-background image, scrub/play/pause frame-by-frame previews, and export H.264 MP4 videos with original audio preserved when present.
- **Assisted Cloak Detection & Colour Profiles:** Draw one or more sampling rectangles on a frozen frame to estimate circular HSV colour ranges (including red hue wrap-around), fine-tune thresholds live, and manually save/load/rename/delete versioned local profiles.
- **Detection Quality & Lighting Monitoring:** Connected-component spatial filtering (`Filtered` / `Unfiltered`), similar-colour interference warnings, and non-blocking lighting-change notifications.
- **Settings Centre:** Persistent preferences for startup workspace, export directory, detection defaults, camera preferences, spatial/lighting monitoring, colour profiles, and sidecar diagnostics.
- **100% Classical Computer Vision:** Uses OpenCV and NumPy only (`cv2.cvtColor`, `cv2.inRange`, morphology, connected components, and alpha compositing). No AI/ML models and no cloud APIs.

---

## System Requirements (Windows)

- **Operating System:** Windows 10 or Windows 11 (64-bit)
- **Processor:** Multi-core x64 CPU (no GPU required)
- **Memory:** 4 GB RAM minimum (8 GB recommended for 1080p video export)
- **Camera:** Standard USB or integrated webcam (optional; Photo and Video Studio work without a camera)

---

## Installation & Usage (For Users)

1. Download the latest release from [GitHub Releases](https://github.com/navaneethrkara56-oss/Invisibility-Studio/releases):
   - **Windows Installer:** `Invisibility Studio-<version>-win-x64.exe` (standard installer with Start Menu / Desktop shortcuts).
   - **Portable ZIP:** `Invisibility Studio-<version>-win-x64.zip` (extract and run `Invisibility Studio.exe` without installing).
2. Launch **Invisibility Studio**.
3. User settings and saved colour profiles are stored in `%APPDATA%\Invisibility Studio\data`, separate from application binaries, so upgrades and uninstalls preserve your data.

---

## Screenshots

- *Live Studio (Background Calibration & Invisibility Effect):* `docs/screenshots/live-studio.png` *(placeholder)*
- *Assisted Cloak Detection & Profile Editor:* `docs/screenshots/assisted-detection.png` *(placeholder)*
- *Photo Studio & Video Studio:* `docs/screenshots/photo-video-studio.png` *(placeholder)*

---

## Project Structure

```text
Invisibility-Studio/
├── .github/workflows/       # GitHub Actions Windows build & release workflow
├── backend/                 # Python FastAPI + OpenCV + NumPy CV engine
│   ├── app/
│   │   ├── api/             # FastAPI routers (health, camera, capture, processing, profiles, photo, video, settings)
│   │   ├── core/            # Logging and bundled FFmpeg/FFprobe path resolution
│   │   ├── cv/              # ColorDetector, MaskProcessor, BackgroundCompositor, profile_estimator, lighting_monitor
│   │   └── services/        # CameraService, CaptureService, ProcessingService, PhotoService, VideoService, ProfileService, SettingsService
│   ├── tests/               # Pytest suite
│   ├── invisibility-engine.spec
│   └── main.py
├── build/                   # Windows app icon (icon.ico)
├── docs/                    # Architecture, development, installation, and milestone docs
├── electron/                # Electron main process, preload bridge, PythonManager sidecar supervisor
├── scripts/                 # Electron launcher (clears ELECTRON_RUN_AS_NODE)
├── src/                     # React + TypeScript + Tailwind + Zustand frontend
├── electron-builder.yml     # NSIS installer & portable ZIP packaging config
├── LICENSE                  # GNU GPL v3.0
└── THIRD_PARTY_NOTICES.md   # Bundled FFmpeg & library attributions
```

---

## Development Setup (For Developers)

### Prerequisites

- Windows 10/11 (64-bit)
- Python 3.12+
- Node.js 20+ and npm
- FFmpeg & FFprobe (in `vendor/ffmpeg/` or on `PATH` for development)

### Run from Source

```powershell
# 1. Install Node/Electron dependencies
npm install

# 2. Create Python virtual environment and install dependencies
python -m venv backend\.venv
.\backend\.venv\Scripts\pip.exe install -r backend\requirements.txt -r backend\requirements-dev.txt

# 3. Run tests and typecheck
npm run test:backend
npm run typecheck

# 4. Launch in development mode (Vite + Electron + Python sidecar)
npm run dev
```

### Build & Package Windows Release Locally

```powershell
# Ensure ffmpeg.exe and ffprobe.exe are present in vendor/ffmpeg/
npm run package:win
```

Outputs are generated in `release/`:
- `release/Invisibility Studio-<version>-win-x64.exe` (NSIS installer)
- `release/Invisibility Studio-<version>-win-x64.zip` (Portable ZIP)

### Automated GitHub Releases

Pushing a semantic version tag triggers `.github/workflows/release.yml` on `windows-latest`, which runs tests, builds the PyInstaller sidecar, packages the installer and portable ZIP with official `gyan.dev` FFmpeg essentials binaries, and publishes them as GitHub Release assets:

```powershell
git tag v1.0.0
git push origin v1.0.0
```

---

## Known Limitations

- **Stationary Camera Required:** Moving the camera after background calibration breaks alignment and requires recalibration.
- **Solid Cloak Colour:** Works best with a solid, saturated cloak colour distinct from the background and skin tones.
- **Silent Live Recording:** Live Studio processed recordings do not capture microphone audio.
- **Hardware Capture Rate:** Actual live FPS depends on the physical webcam and room lighting (some webcams capture at ~15 FPS even when 30 FPS is requested).

---

## Troubleshooting

- **Webcam not detected or busy:** Close other apps using the camera (Zoom, Teams, Camera app) and click **Refresh** in Live Studio.
- **Background capture rejected:** Ensure nobody is inside the camera frame and the camera is completely still during the countdown.
- **Objects matching the cloak colour disappear:** Use **Assisted Detection** to tighten the HSV range, enable **Spatial Filtering**, or choose a cloak colour not present in the background.
- **Electron launches in Node mode (`app.whenReady` undefined):** Always start the app using `npm run dev` or `npm start`, which invokes `scripts/launch-electron.cjs` to clear `ELECTRON_RUN_AS_NODE`.

---

## Contributing & License

See [CONTRIBUTING.md](CONTRIBUTING.md) for contribution guidelines.

Invisibility Studio is licensed under the **GNU General Public License v3.0** — see [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
