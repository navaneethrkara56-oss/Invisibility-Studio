import { useEffect, useRef, useState, type MouseEvent } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Camera,
  CameraOff,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Download,
  Eye,
  Loader2,
  Pipette,
  Play,
  RefreshCw,
  Sliders,
  Sparkles,
  Square,
  SquareDashedMousePointer,
  Trash2,
} from "lucide-react";
import { AssistedDetectionModal } from "../components/AssistedDetectionModal";
import { SavedProfilesBar } from "../components/SavedProfilesBar";
import { SpatialFilteringControls } from "../components/SpatialFilteringControls";
import {
  backendClient,
  type CalibrationStatus,
  type CameraStatus,
  type ColorPreset,
  type HSVRange,
  type InterferenceAnalysis,
  type LightingStatus,
  type LiveRecordingStatus,
  type PreviewMode,
  type ProcessingStatus,
} from "../services/backendClient";
import { useAppStore } from "../store/appStore";

const RESOLUTION_OPTIONS = [
  { label: "640 x 480 (SD)", width: 640, height: 480 },
  { label: "1280 x 720 (HD)", width: 1280, height: 720 },
  { label: "1920 x 1080 (Full HD)", width: 1920, height: 1080 },
];

const FPS_OPTIONS = [15, 24, 30, 60];

const KERNEL_OPTIONS = [3, 5, 7, 9, 11];

const COLOR_PRESETS: Array<{
  id: ColorPreset;
  label: string;
  swatchClass: string;
}> = [
  { id: "red", label: "Red", swatchClass: "bg-red-500" },
  { id: "green", label: "Green", swatchClass: "bg-emerald-500" },
  { id: "blue", label: "Blue", swatchClass: "bg-blue-500" },
  { id: "yellow", label: "Yellow", swatchClass: "bg-yellow-400" },
  { id: "magenta", label: "Magenta", swatchClass: "bg-fuchsia-500" },
  { id: "cyan", label: "Cyan", swatchClass: "bg-cyan-400" },
  { id: "custom", label: "Custom", swatchClass: "bg-zinc-400" },
];

const PREVIEW_MODES: Array<{ id: PreviewMode; label: string }> = [
  { id: "original", label: "Original" },
  { id: "mask", label: "Cloak Mask" },
  { id: "overlay", label: "Overlay" },
  { id: "invisibility", label: "Invisibility Effect" },
];

type PreviewConnectionState =
  | "offline"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "disconnected";

const CONNECTION_BADGE: Record<
  PreviewConnectionState,
  { label: string; className: string }
> = {
  offline: { label: "Engine Offline", className: "text-zinc-500" },
  connecting: { label: "Connecting...", className: "text-amber-400" },
  connected: { label: "Connected", className: "text-emerald-400" },
  reconnecting: { label: "Reconnecting...", className: "text-amber-400" },
  disconnected: { label: "Disconnected", className: "text-zinc-400" },
};

export function LiveStudioPage() {
  const backendStatus = useAppStore((s) => s.backendStatus);
  const cameraDevices = useAppStore((s) => s.cameraDevices);
  const cameraStatus = useAppStore((s) => s.cameraStatus);
  const selectedDeviceIndex = useAppStore((s) => s.selectedDeviceIndex);
  const requestedWidth = useAppStore((s) => s.requestedWidth);
  const requestedHeight = useAppStore((s) => s.requestedHeight);
  const requestedFps = useAppStore((s) => s.requestedFps);
  const isProbingCameras = useAppStore((s) => s.isProbingCameras);
  const isStartingCamera = useAppStore((s) => s.isStartingCamera);
  const isCapturingBackground = useAppStore((s) => s.isCapturingBackground);
  const calibrationActionError = useAppStore((s) => s.calibrationActionError);
  const backgroundPreviewVersion = useAppStore(
    (s) => s.backgroundPreviewVersion
  );
  const processingState = useAppStore((s) => s.processingState);
  const customHexColor = useAppStore((s) => s.customHexColor);

  const selectCameraDevice = useAppStore((s) => s.selectCameraDevice);
  const setResolution = useAppStore((s) => s.setResolution);
  const setRequestedFps = useAppStore((s) => s.setRequestedFps);
  const setCameraStatus = useAppStore((s) => s.setCameraStatus);
  const syncStreamStatus = useAppStore((s) => s.syncStreamStatus);
  const fetchProcessingConfig = useAppStore((s) => s.fetchProcessingConfig);
  const appSettings = useAppStore((s) => s.appSettings);
  const updateProcessingConfig = useAppStore((s) => s.updateProcessingConfig);
  const applyCustomHexColor = useAppStore((s) => s.applyCustomHexColor);
  const sampleColorAt = useAppStore((s) => s.sampleColorAt);
  const captureBackground = useAppStore((s) => s.captureBackground);
  const startEffect = useAppStore((s) => s.startEffect);
  const stopEffect = useAppStore((s) => s.stopEffect);
  const probeCameras = useAppStore((s) => s.probeCameras);
  const startCamera = useAppStore((s) => s.startCamera);
  const stopCamera = useAppStore((s) => s.stopCamera);

  const [frameUrl, setFrameUrl] = useState<string | null>(null);
  const [wsState, setWsState] = useState<PreviewConnectionState>("offline");
  const [previewFps, setPreviewFps] = useState<number>(0);
  const [isSamplingMode, setIsSamplingMode] = useState(false);
  const [showAdvancedHsv, setShowAdvancedHsv] = useState(false);
  const [countdownSeconds, setCountdownSeconds] = useState<number | null>(null);
  const [recordingNonce, setRecordingNonce] = useState(0);
  const [recordingError, setRecordingError] = useState<string | null>(null);
  const [recordingExportPath, setRecordingExportPath] = useState<string | null>(
    null
  );
  const [isRecordingBusy, setIsRecordingBusy] = useState(false);
  const [showAssistedModal, setShowAssistedModal] = useState(false);

  const prevUrlRef = useRef<string | null>(null);
  const frameCounterRef = useRef<{ count: number; windowStart: number }>({
    count: 0,
    windowStart: performance.now(),
  });

  const isBackendRunning = backendStatus.state === "running";
  const isCameraRunning = Boolean(cameraStatus?.running);

  useEffect(() => {
    const clearFrame = () => {
      if (prevUrlRef.current) {
        URL.revokeObjectURL(prevUrlRef.current);
        prevUrlRef.current = null;
      }
      setFrameUrl(null);
      setPreviewFps(0);
    };

    if (!isBackendRunning) {
      setWsState("offline");
      clearFrame();
      return;
    }

    let disposed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    const connect = () => {
      if (disposed) return;
      setWsState(attempt === 0 ? "connecting" : "reconnecting");

      const wsUrl = backendClient.getPreviewWebSocketUrl(backendStatus.baseUrl);
      ws = new WebSocket(wsUrl);
      ws.binaryType = "blob";

      ws.onopen = () => {
        if (disposed) return;
        attempt = 0;
        setWsState("connected");
        frameCounterRef.current = {
          count: 0,
          windowStart: performance.now(),
        };
      };

      ws.onmessage = (event) => {
        if (disposed) return;
        if (typeof event.data === "string") {
          try {
            const parsed = JSON.parse(event.data) as {
              type?: string;
              camera?: CameraStatus;
              processing?: ProcessingStatus;
              interference?: InterferenceAnalysis;
              lighting?: LightingStatus;
              calibration?: CalibrationStatus;
              effect_active?: boolean;
              preview_mode?: PreviewMode;
              recording?: LiveRecordingStatus;
            };
            if (parsed.type === "status") {
              if (parsed.camera) {
                setCameraStatus(parsed.camera);
                if (!parsed.camera.running) {
                  clearFrame();
                }
              }
              syncStreamStatus({
                processing: parsed.processing,
                interference: parsed.interference,
                lighting: parsed.lighting,
                calibration: parsed.calibration,
                effect_active: parsed.effect_active,
                preview_mode: parsed.preview_mode,
                recording: parsed.recording,
              });
            }
          } catch {
            // Ignore malformed status packets.
          }
          return;
        }

        if (event.data instanceof Blob) {
          const nextUrl = URL.createObjectURL(event.data);
          if (prevUrlRef.current) {
            URL.revokeObjectURL(prevUrlRef.current);
          }
          prevUrlRef.current = nextUrl;
          setFrameUrl(nextUrl);

          const counter = frameCounterRef.current;
          counter.count += 1;
          const now = performance.now();
          const elapsedMs = now - counter.windowStart;
          if (elapsedMs >= 1000) {
            setPreviewFps(
              Math.round((counter.count / (elapsedMs / 1000)) * 10) / 10
            );
            counter.count = 0;
            counter.windowStart = now;
          }
        }
      };

      ws.onerror = () => {
        // Let onclose handle reconnection.
      };

      ws.onclose = () => {
        if (disposed) return;
        setWsState("reconnecting");
        setPreviewFps(0);
        attempt += 1;
        const delayMs = Math.min(3000, 600 + attempt * 400);
        reconnectTimer = window.setTimeout(connect, delayMs);
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      if (ws) {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        ws.close();
      }
      clearFrame();
      setWsState("disconnected");
    };
  }, [
    isBackendRunning,
    backendStatus.baseUrl,
    setCameraStatus,
    syncStreamStatus,
  ]);

  useEffect(() => {
    if (countdownSeconds === null) return;
    if (!isCameraRunning) {
      setCountdownSeconds(null);
      return;
    }
    if (countdownSeconds === 0) {
      setCountdownSeconds(null);
      void captureBackground();
      return;
    }
    const timer = window.setTimeout(() => {
      setCountdownSeconds((prev) => (prev !== null ? prev - 1 : null));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [countdownSeconds, isCameraRunning, captureBackground]);

  const handlePreviewClick = (event: MouseEvent<HTMLImageElement>) => {
    if (!isSamplingMode || !isCameraRunning) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.min(
      1,
      Math.max(0, (event.clientX - rect.left) / rect.width)
    );
    const y = Math.min(
      1,
      Math.max(0, (event.clientY - rect.top) / rect.height)
    );
    setIsSamplingMode(false);
    void sampleColorAt(x, y);
  };

  const handleRangeFieldChange = (
    rangeIdx: number,
    field: keyof HSVRange,
    value: number
  ) => {
    if (!processingState) return;
    const updated = processingState.detection.ranges.map((r, idx) => {
      if (idx !== rangeIdx) return r;
      const next = { ...r, [field]: value };
      if (next.h_min > next.h_max) {
        if (field === "h_min") next.h_max = next.h_min;
        else next.h_min = next.h_max;
      }
      if (next.s_min > next.s_max) {
        if (field === "s_min") next.s_max = next.s_min;
        else next.s_min = next.s_max;
      }
      if (next.v_min > next.v_max) {
        if (field === "v_min") next.v_max = next.v_min;
        else next.v_min = next.v_max;
      }
      return next;
    });
    void updateProcessingConfig({ ranges: updated });
  };

  const selectedDevice = cameraDevices.find(
    (d) => d.index === selectedDeviceIndex
  );
  const currentResolutionValue = `${requestedWidth}x${requestedHeight}`;
  const wsBadge = CONNECTION_BADGE[wsState];

  const activePreset = processingState?.detection.preset ?? "red";
  const activePreviewMode = processingState?.preview_mode ?? "overlay";
  const effectActive = Boolean(processingState?.effect_active);
  const calibration = processingState?.calibration;
  const isCalibrated = Boolean(calibration?.calibrated);
  const calibrationError = calibrationActionError ?? calibration?.error ?? null;

  const sensitivity = processingState?.detection.sensitivity ?? 50;
  const noiseRemoval = processingState?.refinement.noise_removal ?? 2;
  const kernelSize = processingState?.refinement.kernel_size ?? 5;
  const edgeFeather = processingState?.refinement.edge_feather ?? 0;
  const minComponentArea =
    processingState?.refinement.min_component_area ?? 150;
  const spatialFilteringEnabled =
    processingState?.refinement.spatial_filtering_enabled ?? true;
  const procStatus = processingState?.status;
  const interference = processingState?.interference;
  const lighting = processingState?.lighting;
  const recording = processingState?.recording;
  const isLiveRecording = recording?.state === "recording";
  const hasRecordedOutput = recording?.state === "recorded";

  const recordingUnavailableReason = !isBackendRunning
    ? "Python engine is offline."
    : !isCameraRunning
      ? "Start camera preview first."
      : !isCalibrated
        ? "Capture a clean background reference first."
        : !effectActive
          ? "Start the invisibility effect to record processed output."
          : null;

  const handleStartLiveRecording = async () => {
    if (!isBackendRunning) return;
    setRecordingError(null);
    setRecordingExportPath(null);
    setIsRecordingBusy(true);
    try {
      const status = await backendClient.startLiveRecording(
        backendStatus.baseUrl
      );
      syncStreamStatus({ recording: status });
    } catch (err) {
      setRecordingError(
        err instanceof Error ? err.message : "Failed to start recording."
      );
    } finally {
      setIsRecordingBusy(false);
    }
  };

  const handleStopLiveRecording = async () => {
    if (!isBackendRunning) return;
    setRecordingError(null);
    setIsRecordingBusy(true);
    try {
      const status = await backendClient.stopLiveRecording(
        backendStatus.baseUrl
      );
      syncStreamStatus({ recording: status });
      setRecordingNonce((n) => n + 1);
    } catch (err) {
      setRecordingError(
        err instanceof Error ? err.message : "Failed to stop recording."
      );
    } finally {
      setIsRecordingBusy(false);
    }
  };

  const handleExportLiveRecording = async () => {
    if (!isBackendRunning || !window.electronAPI) return;
    setRecordingError(null);
    const saved = await window.electronAPI.saveVideoDialog(
      appSettings?.general.default_export_dir
    );
    if (saved.canceled || !saved.filePath) return;
    setIsRecordingBusy(true);
    try {
      const res = await backendClient.exportLiveRecording(
        backendStatus.baseUrl,
        saved.filePath
      );
      setRecordingExportPath(res.output_path);
    } catch (err) {
      setRecordingError(
        err instanceof Error ? err.message : "Failed to export recording."
      );
    } finally {
      setIsRecordingBusy(false);
    }
  };

  const handleDiscardLiveRecording = async () => {
    if (!isBackendRunning) return;
    setRecordingError(null);
    setRecordingExportPath(null);
    const status = await backendClient.discardLiveRecording(
      backendStatus.baseUrl
    );
    syncStreamStatus({ recording: status });
  };

  return (
    <div className="flex h-full flex-col gap-4 p-6">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-surface-700/80 pb-4">
        <div>
          <h1 className="text-xl font-semibold text-zinc-100">Live Studio</h1>
          <p className="text-sm text-zinc-400">
            Calibrate a clean background, select your cloak colour, and run the
            live invisibility effect.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Camera device"
            disabled={!isBackendRunning || isStartingCamera}
            value={selectedDeviceIndex}
            onChange={(e) => void selectCameraDevice(Number(e.target.value))}
            className="rounded-md border border-surface-700 bg-surface-900 px-3 py-1.5 text-sm text-zinc-200 disabled:opacity-50"
          >
            {cameraDevices.length === 0 ? (
              <option value={0}>No camera detected</option>
            ) : (
              cameraDevices.map((dev) => (
                <option key={dev.index} value={dev.index}>
                  {dev.name} ({dev.backend})
                </option>
              ))
            )}
          </select>

          <button
            type="button"
            disabled={!isBackendRunning || isProbingCameras}
            onClick={() => void probeCameras()}
            className="inline-flex items-center gap-1.5 rounded-md border border-surface-700 bg-surface-850 px-3 py-1.5 text-sm font-medium text-zinc-200 transition-colors hover:bg-surface-800 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isProbingCameras ? "animate-spin" : ""}`}
            />
            <span>Refresh</span>
          </button>

          <select
            aria-label="Requested resolution"
            disabled={!isBackendRunning || isStartingCamera}
            value={currentResolutionValue}
            onChange={(e) => {
              const [w, h] = e.target.value.split("x").map(Number);
              void setResolution(w, h);
            }}
            className="rounded-md border border-surface-700 bg-surface-900 px-3 py-1.5 text-sm text-zinc-200 disabled:opacity-50"
          >
            {RESOLUTION_OPTIONS.map((opt) => (
              <option
                key={`${opt.width}x${opt.height}`}
                value={`${opt.width}x${opt.height}`}
              >
                {opt.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Requested FPS"
            disabled={!isBackendRunning || isStartingCamera}
            value={requestedFps}
            onChange={(e) => void setRequestedFps(Number(e.target.value))}
            className="rounded-md border border-surface-700 bg-surface-900 px-3 py-1.5 text-sm text-zinc-200 disabled:opacity-50"
          >
            {FPS_OPTIONS.map((fps) => (
              <option key={fps} value={fps}>
                {fps} FPS
              </option>
            ))}
          </select>

          {!isCameraRunning ? (
            <button
              type="button"
              disabled={
                !isBackendRunning ||
                cameraDevices.length === 0 ||
                isStartingCamera
              }
              onClick={() => void startCamera()}
              className="inline-flex items-center gap-1.5 rounded-md bg-accent-600 px-3.5 py-1.5 text-sm font-medium text-white transition-colors hover:bg-accent-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isStartingCamera ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              <span>{isStartingCamera ? "Starting..." : "Start Preview"}</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={isStartingCamera}
              onClick={() => {
                setIsSamplingMode(false);
                setCountdownSeconds(null);
                void stopCamera();
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/15 px-3.5 py-1.5 text-sm font-medium text-rose-200 transition-colors hover:bg-rose-500/25 disabled:opacity-50"
            >
              <Square className="h-3.5 w-3.5" />
              <span>Stop Preview</span>
            </button>
          )}
        </div>
      </header>

      {cameraStatus?.error && (
        <div className="flex items-start gap-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <div>
            <span className="font-semibold">Camera Error: </span>
            <span>{cameraStatus.error}</span>
          </div>
        </div>
      )}

      {calibrationError && (
        <div className="flex items-start gap-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <div>
            <span className="font-semibold">Calibration Notice: </span>
            <span>{calibrationError}</span>
          </div>
        </div>
      )}

      {cameraStatus?.fallback_notice && (
        <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <div>
            <span className="font-semibold">Settings Fallback: </span>
            <span>{cameraStatus.fallback_notice}</span>
          </div>
        </div>
      )}

      {isCameraRunning && lighting?.warning_active && lighting.message && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
            <span>{lighting.message}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setIsSamplingMode(false);
              setShowAssistedModal(true);
            }}
            className="rounded border border-amber-500/40 bg-amber-500/20 px-2.5 py-1 text-[11px] font-medium text-amber-100 hover:bg-amber-500/30"
          >
            Recalibrate
          </button>
        </div>
      )}

      <div className="grid min-h-0 flex-1 gap-5 lg:grid-cols-[1fr_350px]">
        <div className="flex min-h-[380px] flex-col overflow-hidden rounded-lg border border-surface-700/80 bg-surface-900">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-surface-700/80 px-4 py-2.5 text-xs text-zinc-400">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5">
                <Eye className="h-3.5 w-3.5 text-zinc-500" />
                <div className="inline-flex rounded-md border border-surface-700 bg-surface-950 p-0.5">
                  {PREVIEW_MODES.map((mode) => {
                    const disabled =
                      !isBackendRunning ||
                      (mode.id === "invisibility" && !isCalibrated);
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        disabled={disabled}
                        onClick={() =>
                          void updateProcessingConfig({ preview_mode: mode.id })
                        }
                        className={`rounded px-2.5 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                          activePreviewMode === mode.id
                            ? "bg-surface-800 text-zinc-100"
                            : "text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        {mode.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {isCameraRunning && (
                <span
                  className={`rounded border px-2 py-0.5 text-[11px] font-medium ${
                    procStatus?.cloak_detected
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                      : "border-zinc-700 bg-surface-950 text-zinc-400"
                  }`}
                >
                  {procStatus?.cloak_detected
                    ? `Cloak Detected (${procStatus.coverage_percent}%)`
                    : "No Cloak Colour Detected"}
                </span>
              )}
            </div>

            <div className="flex items-center gap-4 font-mono">
              <span>
                {cameraStatus?.width && cameraStatus?.height
                  ? `${cameraStatus.width}x${cameraStatus.height}`
                  : "--"}
              </span>
              <span>
                {isCameraRunning ? `${previewFps} preview FPS` : "-- FPS"}
              </span>
              <span className={wsBadge.className}>{wsBadge.label}</span>
            </div>
          </div>

          <div className="relative flex flex-1 items-center justify-center bg-surface-950 p-4">
            {countdownSeconds !== null && (
              <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-surface-950/80 p-6 text-center">
                <div className="text-4xl font-semibold tabular-nums text-zinc-100">
                  {countdownSeconds > 0 ? countdownSeconds : "Capturing..."}
                </div>
                <p className="max-w-sm text-sm text-zinc-300">
                  Step completely out of the camera&apos;s view and keep the
                  camera stationary.
                </p>
                <button
                  type="button"
                  onClick={() => setCountdownSeconds(null)}
                  className="rounded-md border border-surface-600 bg-surface-800 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-surface-700"
                >
                  Cancel
                </button>
              </div>
            )}

            {isSamplingMode && isCameraRunning && (
              <div className="absolute top-3 left-1/2 z-10 -translate-x-1/2 rounded-md border border-accent-500/40 bg-surface-900/95 px-3 py-1.5 text-xs text-zinc-200">
                Click on your cloak in the preview to sample its colour.
              </div>
            )}

            {!isBackendRunning ? (
              <div className="max-w-md space-y-2 text-center">
                <CameraOff className="mx-auto h-10 w-10 text-zinc-600" />
                <div className="text-sm font-medium text-zinc-200">
                  Python Engine Not Running
                </div>
                <p className="text-xs text-zinc-400">
                  Start or restart the Python backend in Settings to probe local
                  webcams and stream live video.
                </p>
              </div>
            ) : isStartingCamera ? (
              <div className="max-w-md space-y-2 text-center">
                <Loader2 className="mx-auto h-9 w-9 animate-spin text-accent-500" />
                <div className="text-sm font-medium text-zinc-200">
                  Initializing Camera...
                </div>
                <p className="text-xs text-zinc-400">
                  Applying {requestedWidth}x{requestedHeight} at {requestedFps}{" "}
                  FPS.
                </p>
              </div>
            ) : isCameraRunning && frameUrl ? (
              <img
                src={frameUrl}
                alt="Live webcam preview"
                onClick={handlePreviewClick}
                className={`max-h-full max-w-full rounded border border-surface-800 object-contain ${
                  isSamplingMode ? "cursor-crosshair" : ""
                }`}
              />
            ) : isCameraRunning && !frameUrl ? (
              <div className="max-w-md space-y-2 text-center">
                <Loader2 className="mx-auto h-8 w-8 animate-spin text-zinc-500" />
                <div className="text-sm font-medium text-zinc-200">
                  Waiting for Video Frames
                </div>
                <p className="text-xs text-zinc-400">
                  Camera is open; establishing live preview stream...
                </p>
              </div>
            ) : cameraDevices.length === 0 || cameraStatus?.error ? (
              <div className="max-w-md space-y-2 text-center">
                <CameraOff className="mx-auto h-10 w-10 text-zinc-600" />
                <div className="text-sm font-medium text-zinc-200">
                  Webcam Unavailable
                </div>
                <p className="text-xs leading-relaxed text-zinc-400">
                  {cameraStatus?.error ??
                    "No webcam was detected on this system. Connect a camera and click Refresh."}
                </p>
              </div>
            ) : (
              <div className="max-w-md space-y-2 text-center">
                <Camera className="mx-auto h-10 w-10 text-zinc-600" />
                <div className="text-sm font-medium text-zinc-200">
                  Ready to Preview
                </div>
                <p className="text-xs text-zinc-400">
                  Click Start Preview, calibrate a clean background, and enable
                  the invisibility effect.
                </p>
              </div>
            )}
          </div>
        </div>

        <aside className="flex flex-col gap-4 overflow-y-auto pr-1">
          <section className="rounded-lg border border-surface-700/80 bg-surface-900 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Background Calibration
              </div>
              <span
                className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium ${
                  isCalibrated
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                    : "border-zinc-700 bg-surface-950 text-zinc-400"
                }`}
              >
                {isCalibrated && <CheckCircle2 className="h-3 w-3" />}
                <span>{isCalibrated ? "Calibrated" : "Not Calibrated"}</span>
              </span>
            </div>

            <p className="text-xs leading-relaxed text-zinc-400">
              Move completely out of the camera&apos;s view before capturing.
              Keep your camera stationary afterwards.
            </p>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={
                  !isBackendRunning ||
                  !isCameraRunning ||
                  isCapturingBackground ||
                  countdownSeconds !== null
                }
                onClick={() => setCountdownSeconds(3)}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md border border-surface-600 bg-surface-800 px-3 py-1.5 text-xs font-medium text-zinc-100 transition-colors hover:bg-surface-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {isCapturingBackground ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Camera className="h-3.5 w-3.5" />
                )}
                <span>
                  {isCapturingBackground
                    ? "Capturing..."
                    : isCalibrated
                      ? "Recapture Background"
                      : "Capture Background"}
                </span>
              </button>

              {!effectActive ? (
                <button
                  type="button"
                  disabled={
                    !isBackendRunning || !isCameraRunning || !isCalibrated
                  }
                  onClick={() => void startEffect()}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md bg-accent-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-accent-500 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Start Effect</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void stopEffect()}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-medium text-rose-200 transition-colors hover:bg-rose-500/25"
                >
                  <Square className="h-3.5 w-3.5" />
                  <span>Stop Effect</span>
                </button>
              )}
            </div>

            {isCalibrated && backgroundPreviewVersion > 0 && (
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between text-[11px] text-zinc-400">
                  <span>Background Reference</span>
                  <span className="font-mono">
                    {calibration?.width}x{calibration?.height}
                  </span>
                </div>
                <img
                  src={backendClient.getBackgroundPreviewUrl(
                    backendStatus.baseUrl,
                    backgroundPreviewVersion
                  )}
                  alt="Captured clean background reference"
                  className="h-24 w-full rounded border border-surface-700 bg-surface-950 object-cover"
                />
              </div>
            )}
          </section>

          <section className="rounded-lg border border-surface-700/80 bg-surface-900 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Processed Recording
              </div>
              {isLiveRecording ? (
                <span className="inline-flex items-center gap-1.5 rounded border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-[11px] font-medium text-rose-200">
                  <span className="h-1.5 w-1.5 rounded-full bg-rose-500 animate-pulse" />
                  <span>REC {recording?.duration_seconds.toFixed(1)}s</span>
                </span>
              ) : hasRecordedOutput ? (
                <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                  Ready
                </span>
              ) : (
                <span className="rounded border border-zinc-700 bg-surface-950 px-2 py-0.5 text-[11px] text-zinc-400">
                  Idle
                </span>
              )}
            </div>

            {recordingUnavailableReason && !isLiveRecording && (
              <p className="text-[11px] leading-relaxed text-zinc-400">
                {recordingUnavailableReason}
              </p>
            )}

            {(recordingError || recording?.error) && (
              <div className="rounded border border-rose-500/35 bg-rose-500/10 px-2.5 py-2 text-[11px] text-rose-200">
                {recordingError ?? recording?.error}
              </div>
            )}

            {recordingExportPath && (
              <div className="rounded border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-2 text-[11px] text-emerald-200">
                Saved processed MP4 to{" "}
                <span className="font-mono">{recordingExportPath}</span>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {!isLiveRecording ? (
                <button
                  type="button"
                  disabled={
                    Boolean(recordingUnavailableReason) || isRecordingBusy
                  }
                  onClick={() => void handleStartLiveRecording()}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md border border-surface-600 bg-surface-800 px-3 py-1.5 text-xs font-medium text-zinc-100 hover:bg-surface-700 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Circle className="h-3 w-3 fill-rose-500 text-rose-500" />
                  <span>Start Recording</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isRecordingBusy}
                  onClick={() => void handleStopLiveRecording()}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/20 px-3 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-500/30"
                >
                  <Square className="h-3.5 w-3.5" />
                  <span>Stop Recording</span>
                </button>
              )}
            </div>

            {(isLiveRecording || hasRecordedOutput) && recording && (
              <dl className="grid grid-cols-2 gap-y-1 text-[11px]">
                <dt className="text-zinc-500">Frames / Dropped</dt>
                <dd className="text-right font-mono text-zinc-200">
                  {recording.frame_count} / {recording.dropped_frames}
                </dd>
                <dt className="text-zinc-500">Target FPS</dt>
                <dd className="text-right font-mono text-zinc-200">
                  {recording.fps} FPS
                </dd>
                <dt className="text-zinc-500">File Size</dt>
                <dd className="text-right font-mono text-zinc-200">
                  {(recording.file_size_bytes / 1024).toFixed(1)} KB
                </dd>
              </dl>
            )}

            {hasRecordedOutput && (
              <div className="space-y-2 border-t border-surface-800 pt-2.5">
                <video
                  key={recordingNonce}
                  src={backendClient.getLiveRecordingPreviewUrl(
                    backendStatus.baseUrl,
                    recordingNonce
                  )}
                  controls
                  className="max-h-40 w-full rounded border border-surface-700 bg-surface-950"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={isRecordingBusy}
                    onClick={() => void handleExportLiveRecording()}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md bg-accent-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-500 disabled:opacity-40"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Save As MP4</span>
                  </button>
                  <button
                    type="button"
                    disabled={isRecordingBusy}
                    onClick={() => void handleDiscardLiveRecording()}
                    className="inline-flex items-center justify-center gap-1 rounded-md border border-surface-700 bg-surface-850 px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-surface-800"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Discard</span>
                  </button>
                </div>
              </div>
            )}
          </section>

          <section className="rounded-lg border border-surface-700/80 bg-surface-900 p-4 space-y-3.5">
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Cloak Colour
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={!isBackendRunning || !isCameraRunning}
                  onClick={() => {
                    setIsSamplingMode(false);
                    setShowAssistedModal(true);
                  }}
                  className="inline-flex items-center gap-1 rounded border border-surface-700 bg-surface-850 px-2 py-1 text-[11px] font-medium text-zinc-200 hover:bg-surface-800 disabled:opacity-40"
                >
                  <SquareDashedMousePointer className="h-3 w-3 text-accent-500" />
                  <span>Assisted Detection</span>
                </button>
                <button
                  type="button"
                  disabled={!isBackendRunning || !isCameraRunning}
                  onClick={() => setIsSamplingMode((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium transition-colors disabled:opacity-40 ${
                    isSamplingMode
                      ? "border-accent-500 bg-accent-500/20 text-blue-200"
                      : "border-surface-700 bg-surface-850 text-zinc-300 hover:bg-surface-800"
                  }`}
                >
                  <Pipette className="h-3 w-3" />
                  <span>{isSamplingMode ? "Cancel" : "Sample"}</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-1.5">
              {COLOR_PRESETS.map((preset) => {
                const isSelected = activePreset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={!isBackendRunning}
                    onClick={() => {
                      if (preset.id === "custom") {
                        void applyCustomHexColor(customHexColor);
                      } else {
                        void updateProcessingConfig({ preset: preset.id });
                      }
                    }}
                    className={`flex items-center gap-1.5 rounded-md border px-2 py-1.5 text-xs font-medium transition-colors ${
                      isSelected
                        ? "border-accent-500 bg-surface-800 text-zinc-100"
                        : "border-surface-700 bg-surface-950/60 text-zinc-400 hover:border-surface-600 hover:text-zinc-200"
                    }`}
                  >
                    <span
                      className={`h-2.5 w-2.5 shrink-0 rounded-full ${preset.swatchClass}`}
                      style={
                        preset.id === "custom"
                          ? { backgroundColor: customHexColor }
                          : undefined
                      }
                    />
                    <span className="truncate">{preset.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
              <label
                htmlFor="custom-cloak-color"
                className="text-xs text-zinc-400"
              >
                Custom Colour Picker
              </label>
              <div className="flex items-center gap-2">
                <span className="font-mono text-[11px] text-zinc-400">
                  {customHexColor}
                </span>
                <input
                  id="custom-cloak-color"
                  type="color"
                  disabled={!isBackendRunning}
                  value={customHexColor}
                  onChange={(e) => void applyCustomHexColor(e.target.value)}
                  className="h-7 w-10 cursor-pointer rounded border border-surface-700 bg-surface-950 p-0.5 disabled:opacity-50"
                />
              </div>
            </div>

            <SavedProfilesBar
              studio="live"
              disabled={!isBackendRunning}
              onApplied={() => fetchProcessingConfig()}
            />
          </section>

          <section className="rounded-lg border border-surface-700/80 bg-surface-900 p-4 space-y-3.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-400">
              <Sliders className="h-3.5 w-3.5" />
              <span>Detection &amp; Mask</span>
            </div>

            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-zinc-400">Detection Sensitivity</span>
                <span className="font-mono text-zinc-200">{sensitivity}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={sensitivity}
                disabled={!isBackendRunning}
                onChange={(e) =>
                  void updateProcessingConfig({
                    sensitivity: Number(e.target.value),
                  })
                }
                className="w-full accent-accent-500"
              />
            </div>

            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-zinc-400">Noise Removal</span>
                <span className="font-mono text-zinc-200">{noiseRemoval}</span>
              </div>
              <input
                type="range"
                min={0}
                max={5}
                value={noiseRemoval}
                disabled={!isBackendRunning}
                onChange={(e) =>
                  void updateProcessingConfig({
                    noise_removal: Number(e.target.value),
                  })
                }
                className="w-full accent-accent-500"
              />
            </div>

            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-zinc-400">Morphological Kernel</span>
              <select
                aria-label="Morphological kernel size"
                disabled={!isBackendRunning}
                value={kernelSize}
                onChange={(e) =>
                  void updateProcessingConfig({
                    kernel_size: Number(e.target.value),
                  })
                }
                className="rounded border border-surface-700 bg-surface-950 px-2 py-1 text-xs text-zinc-200"
              >
                {KERNEL_OPTIONS.map((k) => (
                  <option key={k} value={k}>
                    {k} x {k} px
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-zinc-400">Edge Feathering</span>
                <span className="font-mono text-zinc-200">{edgeFeather}</span>
              </div>
              <input
                type="range"
                min={0}
                max={15}
                value={edgeFeather}
                disabled={!isBackendRunning}
                onChange={(e) =>
                  void updateProcessingConfig({
                    edge_feather: Number(e.target.value),
                  })
                }
                className="w-full accent-accent-500"
              />
            </div>

            <SpatialFilteringControls
              enabled={spatialFilteringEnabled}
              minComponentArea={minComponentArea}
              disabled={!isBackendRunning}
              interference={interference}
              onToggleEnabled={(enabled) =>
                void updateProcessingConfig({
                  spatial_filtering_enabled: enabled,
                })
              }
              onChangeMinArea={(area) =>
                void updateProcessingConfig({ min_component_area: area })
              }
            />

            <div className="border-t border-surface-700/80 pt-2.5">
              <button
                type="button"
                onClick={() => setShowAdvancedHsv((v) => !v)}
                className="flex w-full items-center justify-between text-xs font-medium text-zinc-300 hover:text-zinc-100"
              >
                <span>Advanced HSV Settings</span>
                {showAdvancedHsv ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>

              {showAdvancedHsv && processingState && (
                <div className="mt-3 space-y-3">
                  {processingState.detection.ranges.map((range, idx) => (
                    <div
                      key={idx}
                      className="space-y-2 rounded border border-surface-700/80 bg-surface-950/70 p-2.5 text-[11px]"
                    >
                      {processingState.detection.ranges.length > 1 && (
                        <div className="font-medium text-zinc-400">
                          HSV Band {idx + 1}
                        </div>
                      )}
                      {(
                        [
                          ["h_min", "Hue Min", 179],
                          ["h_max", "Hue Max", 179],
                          ["s_min", "Sat Min", 255],
                          ["s_max", "Sat Max", 255],
                          ["v_min", "Val Min", 255],
                          ["v_max", "Val Max", 255],
                        ] as const
                      ).map(([field, label, max]) => (
                        <div key={field} className="space-y-0.5">
                          <div className="flex justify-between text-zinc-400">
                            <span>{label}</span>
                            <span className="font-mono text-zinc-200">
                              {range[field]}
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={max}
                            value={range[field]}
                            onChange={(e) =>
                              handleRangeFieldChange(
                                idx,
                                field,
                                Number(e.target.value)
                              )
                            }
                            className="w-full accent-accent-500"
                          />
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          <section className="rounded-lg border border-surface-700/80 bg-surface-900 p-4 space-y-2.5">
            <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Performance &amp; Status
            </div>
            <dl className="grid grid-cols-[1fr_auto] gap-y-1.5 text-xs">
              <dt className="text-zinc-500">Camera</dt>
              <dd className="text-right font-medium text-zinc-200">
                {cameraDevices.length === 0
                  ? "None"
                  : (selectedDevice?.name ?? `Camera ${selectedDeviceIndex}`)}
              </dd>

              <dt className="text-zinc-500">Actual Resolution</dt>
              <dd className="text-right font-mono text-zinc-200">
                {cameraStatus?.width && cameraStatus?.height
                  ? `${cameraStatus.width} x ${cameraStatus.height}`
                  : "--"}
              </dd>

              <dt className="text-zinc-500">Requested FPS</dt>
              <dd className="text-right font-mono text-zinc-200">
                {requestedFps} FPS
              </dd>

              <dt className="text-zinc-500">Camera Capture FPS</dt>
              <dd className="text-right font-mono text-zinc-200">
                {isCameraRunning ? `${cameraStatus?.capture_fps ?? 0} FPS` : "--"}
              </dd>

              <dt className="text-zinc-500">CV Pipeline FPS</dt>
              <dd className="text-right font-mono text-zinc-200">
                {isCameraRunning
                  ? `${procStatus?.processing_fps ?? 0} FPS`
                  : "--"}
              </dd>

              <dt className="text-zinc-500">Measured Preview FPS</dt>
              <dd className="text-right font-mono text-zinc-200">
                {isCameraRunning ? `${previewFps} FPS` : "--"}
              </dd>
            </dl>
          </section>

          <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-3.5">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <p className="text-xs leading-relaxed text-zinc-300">
                Keep your camera completely stationary after capturing the
                background. Camera movement can cause incorrect background
                replacement. Recalibrate if the camera position changes.
              </p>
            </div>
          </div>
        </aside>
      </div>

      <AssistedDetectionModal
        open={showAssistedModal}
        studio="live"
        onApplied={() => fetchProcessingConfig()}
        onClose={() => setShowAssistedModal(false)}
      />
    </div>
  );
}
