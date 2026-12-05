# Milestone Progress

| Milestone | Scope | Status |
| --- | --- | --- |
| **1. Project foundation & desktop/backend communication** | Electron + React + Vite + TS shell, Python FastAPI/Uvicorn sidecar manager, secure IPC, health status, basic webcam preview service, logging, tests, docs | **Completed** |
| **2. Camera management & reliable live preview** | Dedicated capture thread (latest-frame delivery), device switching, resolution/FPS configuration & fallback notices, capture & preview FPS metrics, WebSocket auto-reconnect | **Completed** |
| **3. HSV colour detection & mask controls** | `ColorDetector`, `MaskProcessor`, `ProcessingService`, 6 colour presets + red wrap-around + custom/sampled colour, sensitivity & morphology controls, Original/Mask/Overlay previews, processing FPS | **Completed** |
| **4. Background capture & live invisibility compositing** | `BackgroundCompositor`, multi-frame median background capture & stability validation, 3s countdown calibration, automatic invalidation on camera/resolution change, 4 preview modes, Start/Stop Effect | **Completed** |
| **5. Photo Studio** | `PhotoService`, `/photo/*` API, desktop Open/Save dialogs, JPG/PNG/BMP/WebP import, dimension mismatch guard, 4 preview modes, PNG/JPEG final-only export | **Completed** |
| **6. Webcam capture integration & Video Studio** | Shared `CaptureService` & `WebcamCaptureModal`, Photo Studio webcam capture, `VideoService`, `/video/*` & `/capture/*` APIs, webcam foreground recording, frame-by-frame FFmpeg H.264 MP4 export with audio preservation | **Completed** |
| **7. Optional processed-live recording & export** | Bounded-queue live processed MP4 recording in `ProcessingService`, `/processing/record/*` APIs, Live Studio preview/Save As/Discard controls, disconnect & encoder error handling | **Completed** |
| **Refinement 1: Assisted Cloak Detection & Profiles** | Circular HSV `profile_estimator`, `ProfileService` with versioned local persistence, `/profiles/*` APIs, `AssistedDetectionModal` & `SavedProfilesBar` across Live, Photo, and Video Studio | **Completed** |
| **Refinement 2: Detection Quality & Lighting Monitoring** | Connected-component spatial filtering (`min_component_area`, filtered/unfiltered toggle), interference warnings & overlay highlights, `LightingMonitor` with EMA + consecutive-frame confirmation, schema v2 migration | **Completed** |
| **Refinement 3: Settings Redesign** | 7-section desktop Settings centre (General, Detection, Camera, Processing, Colour Profiles, Appearance, About + Sidecar Diagnostics), `SettingsService` local persistence, directory picker IPC, reset-without-deleting-profiles | **Completed** |
| **8. Windows packaging & public release** | PyInstaller `--onedir` sidecar, bundled FFmpeg/FFprobe without PATH, Electron Builder NSIS installer + Portable ZIP, GPL-3.0 `LICENSE` & `THIRD_PARTY_NOTICES.md`, GitHub Actions release workflow, public GitHub repository | **Completed** |
| **8. Portable Windows packaging & release** | PyInstaller + Electron Builder portable Windows distribution | Planned |
