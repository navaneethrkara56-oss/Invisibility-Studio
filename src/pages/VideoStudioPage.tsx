import { useEffect, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  Film,
  FolderOpen,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Sliders,
  SquareDashedMousePointer,
  X,
} from "lucide-react";
import { AssistedDetectionModal } from "../components/AssistedDetectionModal";
import { SavedProfilesBar } from "../components/SavedProfilesBar";
import { SpatialFilteringControls } from "../components/SpatialFilteringControls";
import { WebcamCaptureModal } from "../components/WebcamCaptureModal";
import {
  backendClient,
  type ColorPreset,
  type HSVRange,
  type PreviewMode,
  type ProcessingConfigUpdate,
  type VideoState,
} from "../services/backendClient";
import { useAppStore } from "../store/appStore";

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
  { id: "original", label: "Original Video" },
  { id: "mask", label: "Cloak Mask" },
  { id: "overlay", label: "Detection Overlay" },
  { id: "invisibility", label: "Invisibility Effect" },
];

const KERNEL_OPTIONS = [3, 5, 7, 9, 11];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function VideoStudioPage() {
  const backendStatus = useAppStore((s) => s.backendStatus);
  const appSettings = useAppStore((s) => s.appSettings);
  const isBackendRunning = backendStatus.state === "running";
  const baseUrl = backendStatus.baseUrl;

  const [videoState, setVideoState] = useState<VideoState | null>(null);
  const [customHex, setCustomHex] = useState("#22c55e");
  const [configVersion, setConfigVersion] = useState(0);
  const [frameIndex, setFrameIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showAdvancedHsv, setShowAdvancedHsv] = useState(false);
  const [modalMode, setModalMode] = useState<"video" | "background" | null>(null);
  const [showAssistedModal, setShowAssistedModal] = useState(false);

  useEffect(() => {
    if (!isBackendRunning) {
      setVideoState(null);
      setIsPlaying(false);
      return;
    }
    void backendClient
      .getVideoState(baseUrl)
      .then((s) => setVideoState(s))
      .catch(() => {});
  }, [isBackendRunning, baseUrl]);

  // Playback timer stepping through frames at video FPS
  const video = videoState?.video;
  const totalFrames = video?.frame_count ?? 0;
  const activeMode = videoState?.preview_mode ?? "invisibility";
  const canPreviewMode =
    Boolean(video) &&
    (activeMode === "original" || Boolean(videoState?.can_process));

  useEffect(() => {
    if (!isPlaying || !canPreviewMode || totalFrames <= 1) return;
    const fps = Math.max(5, Math.min(30, video?.fps ?? 15));
    const intervalMs = Math.round(1000 / fps);
    const timer = window.setInterval(() => {
      setFrameIndex((prev) => {
        if (prev + 1 >= totalFrames) {
          setIsPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [isPlaying, canPreviewMode, totalFrames, video?.fps]);

  // Poll export progress while exporting
  const exportStatus = videoState?.export;
  const isExporting = exportStatus?.status === "exporting";

  useEffect(() => {
    if (!isBackendRunning || !isExporting) return;
    const timer = window.setInterval(() => {
      void backendClient.getVideoState(baseUrl).then((s) => setVideoState(s));
    }, 350);
    return () => window.clearInterval(timer);
  }, [isBackendRunning, isExporting, baseUrl]);

  const handleUploadVideo = async () => {
    if (!isBackendRunning || !window.electronAPI) return;
    setErrorMessage(null);
    const picked = await window.electronAPI.openVideoDialog();
    if (picked.canceled || !picked.filePath) return;

    setIsPlaying(false);
    setIsBusy(true);
    try {
      const next = await backendClient.importVideoFile(baseUrl, picked.filePath);
      setVideoState(next);
      setFrameIndex(0);
      setConfigVersion((v) => v + 1);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to import video."
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleUseRecordedVideo = async () => {
    if (!isBackendRunning) return;
    setErrorMessage(null);
    setIsPlaying(false);
    setIsBusy(true);
    try {
      const next = await backendClient.useRecordedVideo(baseUrl);
      setVideoState(next);
      setFrameIndex(0);
      setConfigVersion((v) => v + 1);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to load recorded video."
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleUploadBackground = async () => {
    if (!isBackendRunning || !window.electronAPI) return;
    setErrorMessage(null);
    const picked = await window.electronAPI.openImageDialog(
      "Select Matching Clean Background Image"
    );
    if (picked.canceled || !picked.filePath) return;

    setIsBusy(true);
    try {
      const next = await backendClient.importVideoBackground(
        baseUrl,
        picked.filePath
      );
      setVideoState(next);
      setConfigVersion((v) => v + 1);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to import background image."
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleUseCapturedBackground = async (snapshotId: string) => {
    if (!isBackendRunning) return;
    setErrorMessage(null);
    setIsBusy(true);
    try {
      const next = await backendClient.useVideoBackgroundCapture(
        baseUrl,
        snapshotId
      );
      setVideoState(next);
      setConfigVersion((v) => v + 1);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to apply captured background."
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleConfigUpdate = async (patch: ProcessingConfigUpdate) => {
    if (!isBackendRunning) return;
    setErrorMessage(null);
    try {
      const next = await backendClient.updateVideoConfig(baseUrl, patch);
      setVideoState(next);
      setConfigVersion((v) => v + 1);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to update settings."
      );
    }
  };

  const handleCustomHex = async (hex: string) => {
    setCustomHex(hex);
    if (!isBackendRunning) return;
    const clean = hex.replace("#", "");
    if (clean.length !== 6) return;
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return;
    try {
      const next = await backendClient.setVideoCustomColor(baseUrl, r, g, b);
      setVideoState(next);
      setConfigVersion((v) => v + 1);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to set custom colour."
      );
    }
  };

  const handleRangeFieldChange = (
    rangeIdx: number,
    field: keyof HSVRange,
    value: number
  ) => {
    if (!videoState) return;
    const updated = videoState.detection.ranges.map((r, idx) => {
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
    void handleConfigUpdate({ ranges: updated });
  };

  const handleExportVideo = async () => {
    if (!isBackendRunning || !videoState?.can_process || !window.electronAPI) {
      return;
    }
    setErrorMessage(null);
    const saved = await window.electronAPI.saveVideoDialog(
      appSettings?.general.default_export_dir
    );
    if (saved.canceled || !saved.filePath) return;

    try {
      const status = await backendClient.startVideoExport(
        baseUrl,
        saved.filePath
      );
      setVideoState((prev) => (prev ? { ...prev, export: status } : prev));
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to start video export."
      );
    }
  };

  const handleCancelExport = async () => {
    if (!isBackendRunning) return;
    const status = await backendClient.cancelVideoExport(baseUrl);
    setVideoState((prev) => (prev ? { ...prev, export: status } : prev));
  };

  const bg = videoState?.background;
  const canProcess = Boolean(videoState?.can_process);
  const activePreset = videoState?.detection.preset ?? "red";
  const sensitivity = videoState?.detection.sensitivity ?? 50;
  const noiseRemoval = videoState?.refinement.noise_removal ?? 2;
  const kernelSize = videoState?.refinement.kernel_size ?? 5;
  const edgeFeather = videoState?.refinement.edge_feather ?? 0;
  const minComponentArea = videoState?.refinement.min_component_area ?? 150;
  const spatialFilteringEnabled =
    videoState?.refinement.spatial_filtering_enabled ?? true;
  const lighting = videoState?.lighting;

  return (
    <div className="flex h-full flex-col gap-4 p-6">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-surface-700/80 pb-4">
        <div>
          <h1 className="text-xl font-semibold text-zinc-100">Video Studio</h1>
          <p className="text-sm text-zinc-400">
            Process uploaded or webcam-recorded foreground videos against a
            stationary clean-background image.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {isExporting ? (
            <button
              type="button"
              onClick={() => void handleCancelExport()}
              className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/15 px-3.5 py-1.5 text-sm font-medium text-rose-200 hover:bg-rose-500/25"
            >
              <X className="h-3.5 w-3.5" />
              <span>Cancel Export</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!isBackendRunning || !canProcess || isBusy}
              onClick={() => void handleExportVideo()}
              className="inline-flex items-center gap-1.5 rounded-md bg-accent-600 px-3.5 py-1.5 text-sm font-medium text-white transition-colors hover:bg-accent-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export MP4</span>
            </button>
          )}
        </div>
      </header>

      {errorMessage && (
        <div className="flex items-start gap-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>{errorMessage}</span>
        </div>
      )}

      {videoState?.dimension_error && (
        <div className="flex items-start gap-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>{videoState.dimension_error}</span>
        </div>
      )}

      {lighting?.warning_active && lighting.message && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
            <span>{lighting.message}</span>
          </div>
          {video && (
            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                setShowAssistedModal(true);
              }}
              className="rounded border border-amber-500/40 bg-amber-500/20 px-2.5 py-1 text-[11px] font-medium text-amber-100 hover:bg-amber-500/30"
            >
              Recalibrate
            </button>
          )}
        </div>
      )}

      {exportStatus?.status === "exporting" && (
        <div className="space-y-1.5 rounded-lg border border-surface-700 bg-surface-900 px-4 py-3 text-xs">
          <div className="flex items-center justify-between text-zinc-200">
            <span className="inline-flex items-center gap-2 font-medium">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-accent-500" />
              <span>Exporting MP4 video...</span>
            </span>
            <span className="font-mono text-zinc-400">
              {exportStatus.current_frame} / {exportStatus.total_frames} frames (
              {exportStatus.percent}%)
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded bg-surface-800">
            <div
              className="h-full bg-accent-500 transition-all"
              style={{ width: `${exportStatus.percent}%` }}
            />
          </div>
        </div>
      )}

      {exportStatus?.status === "completed" && exportStatus.output_path && (
        <div className="flex items-start gap-2.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
          <span>
            Exported processed MP4 video to{" "}
            <span className="font-mono">{exportStatus.output_path}</span>
          </span>
        </div>
      )}

      {exportStatus?.status === "error" && exportStatus.error && (
        <div className="flex items-start gap-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>Export failed: {exportStatus.error}</span>
        </div>
      )}

      <div className="grid min-h-0 flex-1 gap-5 lg:grid-cols-[1fr_350px]">
        <div className="flex min-h-[400px] flex-col overflow-hidden rounded-lg border border-surface-700/80 bg-surface-900">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-surface-700/80 px-4 py-2.5 text-xs text-zinc-400">
            <div className="flex items-center gap-1.5">
              <Eye className="h-3.5 w-3.5 text-zinc-500" />
              <div className="inline-flex rounded-md border border-surface-700 bg-surface-950 p-0.5">
                {PREVIEW_MODES.map((mode) => {
                  const disabled =
                    !isBackendRunning ||
                    (mode.id === "original" ? !video : !canProcess);
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      disabled={disabled}
                      onClick={() =>
                        void handleConfigUpdate({ preview_mode: mode.id })
                      }
                      className={`rounded px-2.5 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                        activeMode === mode.id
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

            <div className="font-mono">
              {video
                ? `${video.width}x${video.height} · ${video.fps} FPS`
                : "--"}
            </div>
          </div>

          <div className="relative flex flex-1 items-center justify-center bg-surface-950 p-4">
            {!isBackendRunning ? (
              <div className="max-w-md space-y-2 text-center">
                <Film className="mx-auto h-10 w-10 text-zinc-600" />
                <div className="text-sm font-medium text-zinc-200">
                  Python Engine Not Running
                </div>
                <p className="text-xs text-zinc-400">
                  Start the Python backend in Settings to process videos.
                </p>
              </div>
            ) : canPreviewMode ? (
              <img
                src={backendClient.getVideoFramePreviewUrl(
                  baseUrl,
                  frameIndex,
                  activeMode,
                  configVersion
                )}
                alt="Video Studio frame preview"
                className="max-h-full max-w-full rounded border border-surface-800 object-contain"
              />
            ) : (
              <div className="max-w-md space-y-2 text-center">
                <Film className="mx-auto h-10 w-10 text-zinc-600" />
                <div className="text-sm font-medium text-zinc-200">
                  Import or Record Foreground Video &amp; Clean Background
                </div>
                <p className="text-xs leading-relaxed text-zinc-400">
                  Provide a foreground video containing the cloak and a matching
                  clean-background image at identical resolution.
                </p>
              </div>
            )}
          </div>

          {video && (
            <div className="flex flex-wrap items-center gap-3 border-t border-surface-700/80 bg-surface-900 px-4 py-2.5 text-xs">
              <button
                type="button"
                disabled={!canPreviewMode}
                onClick={() => {
                  if (frameIndex + 1 >= totalFrames) setFrameIndex(0);
                  setIsPlaying((p) => !p);
                }}
                className="inline-flex items-center gap-1 rounded border border-surface-600 bg-surface-800 px-2.5 py-1 font-medium text-zinc-200 hover:bg-surface-700 disabled:opacity-40"
              >
                {isPlaying ? (
                  <Pause className="h-3.5 w-3.5" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
                <span>{isPlaying ? "Pause" : "Play"}</span>
              </button>

              <button
                type="button"
                disabled={!canPreviewMode}
                onClick={() => {
                  setIsPlaying(false);
                  setFrameIndex(0);
                }}
                className="inline-flex items-center gap-1 rounded border border-surface-700 bg-surface-850 px-2.5 py-1 text-zinc-300 hover:bg-surface-800 disabled:opacity-40"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Restart</span>
              </button>

              <input
                type="range"
                aria-label="Seek video frame"
                min={0}
                max={Math.max(0, totalFrames - 1)}
                value={frameIndex}
                disabled={!canPreviewMode}
                onChange={(e) => {
                  setIsPlaying(false);
                  setFrameIndex(Number(e.target.value));
                }}
                className="min-w-[140px] flex-1 accent-accent-500"
              />

              <span className="font-mono text-[11px] text-zinc-400">
                Frame {frameIndex + 1} / {totalFrames}
              </span>
            </div>
          )}
        </div>

        <aside className="flex flex-col gap-4 overflow-y-auto pr-1">
          <section className="rounded-lg border border-surface-700/80 bg-surface-900 p-4 space-y-3">
            <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Source Media
            </div>

            <div className="space-y-2 rounded border border-surface-700/80 bg-surface-950/60 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-zinc-200">
                    Foreground Video
                  </div>
                  <div className="truncate text-[11px] text-zinc-400">
                    {video
                      ? `${video.filename} (${video.source_type})`
                      : "Video containing the cloak"}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!isBackendRunning || isBusy || isExporting}
                    onClick={() => void handleUploadVideo()}
                    className="inline-flex items-center gap-1 rounded border border-surface-600 bg-surface-800 px-2 py-1 text-xs font-medium text-zinc-200 hover:bg-surface-700 disabled:opacity-40"
                  >
                    <FolderOpen className="h-3 w-3" />
                    <span>{video ? "Replace" : "Upload"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!isBackendRunning || isBusy || isExporting}
                    onClick={() => setModalMode("video")}
                    className="inline-flex items-center gap-1 rounded border border-surface-600 bg-surface-800 px-2 py-1 text-xs font-medium text-zinc-200 hover:bg-surface-700 disabled:opacity-40"
                  >
                    <Camera className="h-3 w-3" />
                    <span>Record</span>
                  </button>
                </div>
              </div>

              {video && (
                <dl className="grid grid-cols-2 gap-y-1 border-t border-surface-800 pt-2 text-[11px]">
                  <dt className="text-zinc-500">Resolution</dt>
                  <dd className="text-right font-mono text-zinc-300">
                    {video.width} x {video.height}
                  </dd>
                  <dt className="text-zinc-500">Duration</dt>
                  <dd className="text-right font-mono text-zinc-300">
                    {video.duration_seconds}s ({video.frame_count} frames)
                  </dd>
                  <dt className="text-zinc-500">Frame Rate</dt>
                  <dd className="text-right font-mono text-zinc-300">
                    {video.fps} FPS
                  </dd>
                  <dt className="text-zinc-500">File Size</dt>
                  <dd className="text-right font-mono text-zinc-300">
                    {formatBytes(video.file_size_bytes)}
                  </dd>
                </dl>
              )}
            </div>

            <div className="space-y-2 rounded border border-surface-700/80 bg-surface-950/60 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-zinc-200">
                    Clean Background
                  </div>
                  <div className="truncate text-[11px] text-zinc-400">
                    {bg
                      ? `${bg.filename} (${bg.width}x${bg.height})`
                      : "Static background image"}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!isBackendRunning || isBusy || isExporting}
                    onClick={() => void handleUploadBackground()}
                    className="inline-flex items-center gap-1 rounded border border-surface-600 bg-surface-800 px-2 py-1 text-xs font-medium text-zinc-200 hover:bg-surface-700 disabled:opacity-40"
                  >
                    <FolderOpen className="h-3 w-3" />
                    <span>{bg ? "Replace" : "Upload"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!isBackendRunning || isBusy || isExporting}
                    onClick={() => setModalMode("background")}
                    className="inline-flex items-center gap-1 rounded border border-surface-600 bg-surface-800 px-2 py-1 text-xs font-medium text-zinc-200 hover:bg-surface-700 disabled:opacity-40"
                  >
                    <Camera className="h-3 w-3" />
                    <span>Capture</span>
                  </button>
                </div>
              </div>
              {bg && isBackendRunning && (
                <img
                  src={backendClient.getVideoBackgroundPreviewUrl(
                    baseUrl,
                    bg.version
                  )}
                  alt="Video Studio clean background"
                  className="h-20 w-full rounded border border-surface-800 bg-surface-950 object-cover"
                />
              )}
            </div>
          </section>

          <section className="rounded-lg border border-surface-700/80 bg-surface-900 p-4 space-y-3.5">
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Cloak Colour
              </div>
              <button
                type="button"
                disabled={!isBackendRunning || !video}
                onClick={() => {
                  setIsPlaying(false);
                  setShowAssistedModal(true);
                }}
                className="inline-flex items-center gap-1 rounded border border-surface-700 bg-surface-850 px-2 py-1 text-[11px] font-medium text-zinc-200 hover:bg-surface-800 disabled:opacity-40"
              >
                <SquareDashedMousePointer className="h-3 w-3 text-accent-500" />
                <span>Assisted Detection</span>
              </button>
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
                        void handleCustomHex(customHex);
                      } else {
                        void handleConfigUpdate({ preset: preset.id });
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
                          ? { backgroundColor: customHex }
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
                htmlFor="video-custom-color"
                className="text-xs text-zinc-400"
              >
                Custom Colour Picker
              </label>
              <div className="flex items-center gap-2">
                <span className="font-mono text-[11px] text-zinc-400">
                  {customHex}
                </span>
                <input
                  id="video-custom-color"
                  type="color"
                  disabled={!isBackendRunning}
                  value={customHex}
                  onChange={(e) => void handleCustomHex(e.target.value)}
                  className="h-7 w-10 cursor-pointer rounded border border-surface-700 bg-surface-950 p-0.5 disabled:opacity-50"
                />
              </div>
            </div>

            <SavedProfilesBar
              studio="video"
              disabled={!isBackendRunning}
              onApplied={async () => {
                const next = await backendClient.getVideoState(baseUrl);
                setVideoState(next);
                setConfigVersion((v) => v + 1);
              }}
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
                  void handleConfigUpdate({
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
                  void handleConfigUpdate({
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
                  void handleConfigUpdate({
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
                  void handleConfigUpdate({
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
              interference={videoState?.interference}
              onToggleEnabled={(enabled) =>
                void handleConfigUpdate({ spatial_filtering_enabled: enabled })
              }
              onChangeMinArea={(area) =>
                void handleConfigUpdate({ min_component_area: area })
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

              {showAdvancedHsv && videoState && (
                <div className="mt-3 space-y-3">
                  {videoState.detection.ranges.map((range, idx) => (
                    <div
                      key={idx}
                      className="space-y-2 rounded border border-surface-700/80 bg-surface-950/70 p-2.5 text-[11px]"
                    >
                      {videoState.detection.ranges.length > 1 && (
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

          <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-3.5">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <p className="text-xs leading-relaxed text-zinc-300">
                The foreground video must be recorded from the exact same
                stationary camera position and resolution as the clean
                background image.
              </p>
            </div>
          </div>
        </aside>
      </div>

      <WebcamCaptureModal
        open={modalMode !== null}
        mode={modalMode === "video" ? "video" : "photo"}
        owner="video"
        title={
          modalMode === "video"
            ? "Record Foreground Video"
            : "Capture Clean Background"
        }
        subtitle={
          modalMode === "video"
            ? "Record foreground footage with your cloak in front of the stationary camera."
            : "Step completely out of frame and keep the camera stationary."
        }
        onAcceptStill={handleUseCapturedBackground}
        onAcceptRecording={handleUseRecordedVideo}
        onClose={() => setModalMode(null)}
      />

      <AssistedDetectionModal
        open={showAssistedModal}
        studio="video"
        videoFrameIndex={frameIndex}
        onApplied={async () => {
          const next = await backendClient.getVideoState(baseUrl);
          setVideoState(next);
          setConfigVersion((v) => v + 1);
        }}
        onClose={() => setShowAssistedModal(false)}
      />
    </div>
  );
}
