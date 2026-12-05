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
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Sliders,
  Sparkles,
  SquareDashedMousePointer,
} from "lucide-react";
import { AssistedDetectionModal } from "../components/AssistedDetectionModal";
import { SavedProfilesBar } from "../components/SavedProfilesBar";
import { SpatialFilteringControls } from "../components/SpatialFilteringControls";
import { WebcamCaptureModal } from "../components/WebcamCaptureModal";
import {
  backendClient,
  type ColorPreset,
  type HSVRange,
  type PhotoExportResult,
  type PhotoState,
  type PreviewMode,
  type ProcessingConfigUpdate,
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
  { id: "original", label: "Original Image" },
  { id: "mask", label: "Cloak Mask" },
  { id: "overlay", label: "Detection Overlay" },
  { id: "invisibility", label: "Invisibility Effect" },
];

const KERNEL_OPTIONS = [3, 5, 7, 9, 11];

export function PhotoStudioPage() {
  const backendStatus = useAppStore((s) => s.backendStatus);
  const appSettings = useAppStore((s) => s.appSettings);
  const isBackendRunning = backendStatus.state === "running";

  const [photoState, setPhotoState] = useState<PhotoState | null>(null);
  const [customHex, setCustomHex] = useState("#22c55e");
  const [resultVersion, setResultVersion] = useState(0);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportFormat, setExportFormat] = useState<"png" | "jpeg">("png");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [exportSuccess, setExportSuccess] = useState<PhotoExportResult | null>(
    null
  );
  const [showAdvancedHsv, setShowAdvancedHsv] = useState(false);
  const [captureTarget, setCaptureTarget] = useState<
    "foreground" | "background" | null
  >(null);
  const [showAssistedModal, setShowAssistedModal] = useState(false);

  useEffect(() => {
    if (!isBackendRunning) {
      setPhotoState(null);
      return;
    }
    void backendClient
      .getPhotoState(backendStatus.baseUrl)
      .then((state) => setPhotoState(state))
      .catch(() => {});
  }, [isBackendRunning, backendStatus.baseUrl]);

  const runProcess = async (stateToCheck?: PhotoState) => {
    const targetState = stateToCheck ?? photoState;
    if (!isBackendRunning || !targetState?.can_process) return;
    setIsProcessing(true);
    setErrorMessage(null);
    try {
      const next = await backendClient.processPhoto(backendStatus.baseUrl);
      setPhotoState(next);
      setResultVersion((v) => v + 1);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to process photographs."
      );
    } finally {
      setIsProcessing(false);
    }
  };

  const handleImport = async (target: "foreground" | "background") => {
    if (!isBackendRunning || !window.electronAPI) return;
    setErrorMessage(null);
    setExportSuccess(null);

    const dialogTitle =
      target === "foreground"
        ? "Select Foreground Photo (With Cloak)"
        : "Select Matching Clean Background Photo";

    const picked = await window.electronAPI.openImageDialog(dialogTitle);
    if (picked.canceled || !picked.filePath) return;

    setIsProcessing(true);
    try {
      const next =
        target === "foreground"
          ? await backendClient.importPhotoForeground(
              backendStatus.baseUrl,
              picked.filePath
            )
          : await backendClient.importPhotoBackground(
              backendStatus.baseUrl,
              picked.filePath
            );
      setPhotoState(next);
      if (next.can_process) {
        const processed = await backendClient.processPhoto(backendStatus.baseUrl);
        setPhotoState(processed);
        setResultVersion((v) => v + 1);
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to import image."
      );
    } finally {
      setIsProcessing(false);
    }
  };

  const handleConfigUpdate = async (patch: ProcessingConfigUpdate) => {
    if (!isBackendRunning) return;
    setErrorMessage(null);
    setExportSuccess(null);
    try {
      const next = await backendClient.updatePhotoConfig(
        backendStatus.baseUrl,
        patch
      );
      setPhotoState(next);
      if (next.can_process && patch.preview_mode === undefined) {
        await runProcess(next);
      } else if (next.can_process && patch.preview_mode !== undefined) {
        setResultVersion((v) => v + 1);
      }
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

    setErrorMessage(null);
    setExportSuccess(null);
    try {
      const next = await backendClient.setPhotoCustomColor(
        backendStatus.baseUrl,
        r,
        g,
        b
      );
      setPhotoState(next);
      if (next.can_process) {
        await runProcess(next);
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to apply custom colour."
      );
    }
  };

  const handleRangeFieldChange = (
    rangeIdx: number,
    field: keyof HSVRange,
    value: number
  ) => {
    if (!photoState) return;
    const updated = photoState.detection.ranges.map((r, idx) => {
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

  const handleAcceptWebcamCapture = async (snapshotId: string) => {
    if (!isBackendRunning || !captureTarget) return;
    setErrorMessage(null);
    setExportSuccess(null);
    setIsProcessing(true);
    try {
      const next = await backendClient.usePhotoCapture(
        backendStatus.baseUrl,
        captureTarget,
        snapshotId
      );
      setPhotoState(next);
      if (next.can_process) {
        const processed = await backendClient.processPhoto(backendStatus.baseUrl);
        setPhotoState(processed);
        setResultVersion((v) => v + 1);
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to apply captured photo."
      );
    } finally {
      setIsProcessing(false);
    }
  };

  const handleExport = async () => {
    if (!isBackendRunning || !photoState?.can_process || !window.electronAPI) {
      return;
    }
    setErrorMessage(null);
    setExportSuccess(null);

    const saved = await window.electronAPI.saveImageDialog(
      exportFormat,
      appSettings?.general.default_export_dir
    );
    if (saved.canceled || !saved.filePath) return;

    setIsExporting(true);
    try {
      const result = await backendClient.exportPhoto(
        backendStatus.baseUrl,
        saved.filePath,
        exportFormat,
        95
      );
      setExportSuccess(result);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to export image."
      );
    } finally {
      setIsExporting(false);
    }
  };

  const fg = photoState?.foreground;
  const bg = photoState?.background;
  const canProcess = Boolean(photoState?.can_process);
  const activeMode = photoState?.preview_mode ?? "invisibility";
  const activePreset = photoState?.detection.preset ?? "red";
  const sensitivity = photoState?.detection.sensitivity ?? 50;
  const noiseRemoval = photoState?.refinement.noise_removal ?? 2;
  const kernelSize = photoState?.refinement.kernel_size ?? 5;
  const edgeFeather = photoState?.refinement.edge_feather ?? 0;
  const minComponentArea = photoState?.refinement.min_component_area ?? 150;
  const spatialFilteringEnabled =
    photoState?.refinement.spatial_filtering_enabled ?? true;

  return (
    <div className="flex h-full flex-col gap-4 p-6">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-surface-700/80 pb-4">
        <div>
          <h1 className="text-xl font-semibold text-zinc-100">Photo Studio</h1>
          <p className="text-sm text-zinc-400">
            Import a foreground photograph and matching clean background to
            export an invisibility composite.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!isBackendRunning || !canProcess || isProcessing}
            onClick={() => void runProcess()}
            className="inline-flex items-center gap-1.5 rounded-md border border-surface-600 bg-surface-800 px-3 py-1.5 text-sm font-medium text-zinc-100 transition-colors hover:bg-surface-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isProcessing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5 text-accent-500" />
            )}
            <span>{isProcessing ? "Processing..." : "Generate Composite"}</span>
          </button>

          <select
            aria-label="Export image format"
            disabled={!isBackendRunning || !canProcess || isExporting}
            value={exportFormat}
            onChange={(e) => setExportFormat(e.target.value as "png" | "jpeg")}
            className="rounded-md border border-surface-700 bg-surface-900 px-2.5 py-1.5 text-sm text-zinc-200 disabled:opacity-40"
          >
            <option value="png">PNG</option>
            <option value="jpeg">JPEG</option>
          </select>

          <button
            type="button"
            disabled={!isBackendRunning || !canProcess || isExporting}
            onClick={() => void handleExport()}
            className="inline-flex items-center gap-1.5 rounded-md bg-accent-600 px-3.5 py-1.5 text-sm font-medium text-white transition-colors hover:bg-accent-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isExporting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            <span>{isExporting ? "Exporting..." : "Export Image"}</span>
          </button>
        </div>
      </header>

      {errorMessage && (
        <div className="flex items-start gap-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>{errorMessage}</span>
        </div>
      )}

      {photoState?.dimension_error && (
        <div className="flex items-start gap-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>{photoState.dimension_error}</span>
        </div>
      )}

      {exportSuccess && (
        <div className="flex items-start gap-2.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
          <span>
            Exported {exportSuccess.width}x{exportSuccess.height}{" "}
            {exportSuccess.format.toUpperCase()} image to{" "}
            <span className="font-mono">{exportSuccess.output_path}</span>
          </span>
        </div>
      )}

      <div className="grid min-h-0 flex-1 gap-5 lg:grid-cols-[1fr_350px]">
        <div className="flex min-h-[400px] flex-col overflow-hidden rounded-lg border border-surface-700/80 bg-surface-900">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-surface-700/80 px-4 py-2.5 text-xs text-zinc-400">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5">
                <Eye className="h-3.5 w-3.5 text-zinc-500" />
                <div className="inline-flex rounded-md border border-surface-700 bg-surface-950 p-0.5">
                  {PREVIEW_MODES.map((mode) => {
                    const disabled =
                      !isBackendRunning ||
                      (mode.id === "original" ? !fg : !canProcess);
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

              {photoState?.has_result && (
                <span
                  className={`rounded border px-2 py-0.5 text-[11px] font-medium ${
                    photoState.status.cloak_detected
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                      : "border-zinc-700 bg-surface-950 text-zinc-400"
                  }`}
                >
                  {photoState.status.cloak_detected
                    ? `Cloak Detected (${photoState.status.coverage_percent}%)`
                    : "No Cloak Colour Detected"}
                </span>
              )}
            </div>

            <div className="font-mono">
              {fg ? `${fg.width} x ${fg.height}` : "--"}
            </div>
          </div>

          <div className="relative flex flex-1 items-center justify-center bg-surface-950 p-4">
            {isProcessing && (
              <div className="absolute inset-0 z-10 flex items-center justify-center bg-surface-950/70">
                <div className="flex items-center gap-2 rounded-md border border-surface-700 bg-surface-900 px-3.5 py-2 text-xs text-zinc-200">
                  <Loader2 className="h-4 w-4 animate-spin text-accent-500" />
                  <span>Processing photograph...</span>
                </div>
              </div>
            )}

            {!isBackendRunning ? (
              <div className="max-w-md space-y-2 text-center">
                <ImageIcon className="mx-auto h-10 w-10 text-zinc-600" />
                <div className="text-sm font-medium text-zinc-200">
                  Python Engine Not Running
                </div>
                <p className="text-xs text-zinc-400">
                  Start the Python backend in Settings to import and process
                  photographs.
                </p>
              </div>
            ) : canProcess && photoState?.has_result ? (
              <img
                src={backendClient.getPhotoResultPreviewUrl(
                  backendStatus.baseUrl,
                  activeMode,
                  resultVersion
                )}
                alt="Photo Studio result preview"
                className="max-h-full max-w-full rounded border border-surface-800 object-contain"
              />
            ) : fg && activeMode === "original" ? (
              <img
                src={backendClient.getPhotoSourcePreviewUrl(
                  backendStatus.baseUrl,
                  "foreground",
                  fg.version
                )}
                alt="Imported foreground photo"
                className="max-h-full max-w-full rounded border border-surface-800 object-contain"
              />
            ) : (
              <div className="max-w-md space-y-2 text-center">
                <ImageIcon className="mx-auto h-10 w-10 text-zinc-600" />
                <div className="text-sm font-medium text-zinc-200">
                  Import Foreground &amp; Clean Background
                </div>
                <p className="text-xs leading-relaxed text-zinc-400">
                  Select both a foreground photograph containing the cloak and a
                  matching clean background photograph with identical framing
                  and dimensions.
                </p>
              </div>
            )}
          </div>
        </div>

        <aside className="flex flex-col gap-4 overflow-y-auto pr-1">
          <section className="rounded-lg border border-surface-700/80 bg-surface-900 p-4 space-y-3">
            <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Source Photographs
            </div>

            <div className="space-y-2 rounded border border-surface-700/80 bg-surface-950/60 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-zinc-200">
                    Foreground Image
                  </div>
                  <div className="truncate text-[11px] text-zinc-400">
                    {fg
                      ? `${fg.filename} (${fg.width}x${fg.height})`
                      : "Photo containing the cloak"}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!isBackendRunning || isProcessing}
                    onClick={() => void handleImport("foreground")}
                    className="inline-flex items-center gap-1 rounded border border-surface-600 bg-surface-800 px-2 py-1 text-xs font-medium text-zinc-200 hover:bg-surface-700 disabled:opacity-40"
                  >
                    <FolderOpen className="h-3 w-3" />
                    <span>{fg ? "Replace" : "Upload"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!isBackendRunning || isProcessing}
                    onClick={() => setCaptureTarget("foreground")}
                    className="inline-flex items-center gap-1 rounded border border-surface-600 bg-surface-800 px-2 py-1 text-xs font-medium text-zinc-200 hover:bg-surface-700 disabled:opacity-40"
                  >
                    <Camera className="h-3 w-3" />
                    <span>Capture</span>
                  </button>
                </div>
              </div>
              {fg && isBackendRunning && (
                <img
                  src={backendClient.getPhotoSourcePreviewUrl(
                    backendStatus.baseUrl,
                    "foreground",
                    fg.version
                  )}
                  alt="Foreground thumbnail"
                  className="h-20 w-full rounded border border-surface-800 bg-surface-950 object-cover"
                />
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
                      : "Matching photo without cloak"}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!isBackendRunning || isProcessing}
                    onClick={() => void handleImport("background")}
                    className="inline-flex items-center gap-1 rounded border border-surface-600 bg-surface-800 px-2 py-1 text-xs font-medium text-zinc-200 hover:bg-surface-700 disabled:opacity-40"
                  >
                    <FolderOpen className="h-3 w-3" />
                    <span>{bg ? "Replace" : "Upload"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!isBackendRunning || isProcessing}
                    onClick={() => setCaptureTarget("background")}
                    className="inline-flex items-center gap-1 rounded border border-surface-600 bg-surface-800 px-2 py-1 text-xs font-medium text-zinc-200 hover:bg-surface-700 disabled:opacity-40"
                  >
                    <Camera className="h-3 w-3" />
                    <span>Capture</span>
                  </button>
                </div>
              </div>
              {bg && isBackendRunning && (
                <img
                  src={backendClient.getPhotoSourcePreviewUrl(
                    backendStatus.baseUrl,
                    "background",
                    bg.version
                  )}
                  alt="Clean background thumbnail"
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
                disabled={!isBackendRunning || !fg}
                onClick={() => setShowAssistedModal(true)}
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
                htmlFor="photo-custom-color"
                className="text-xs text-zinc-400"
              >
                Custom Colour Picker
              </label>
              <div className="flex items-center gap-2">
                <span className="font-mono text-[11px] text-zinc-400">
                  {customHex}
                </span>
                <input
                  id="photo-custom-color"
                  type="color"
                  disabled={!isBackendRunning}
                  value={customHex}
                  onChange={(e) => void handleCustomHex(e.target.value)}
                  className="h-7 w-10 cursor-pointer rounded border border-surface-700 bg-surface-950 p-0.5 disabled:opacity-50"
                />
              </div>
            </div>

            <SavedProfilesBar
              studio="photo"
              disabled={!isBackendRunning}
              onApplied={async () => {
                const next = await backendClient.getPhotoState(
                  backendStatus.baseUrl
                );
                setPhotoState(next);
                if (next.can_process) {
                  await runProcess(next);
                }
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
              interference={photoState?.interference}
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

              {showAdvancedHsv && photoState && (
                <div className="mt-3 space-y-3">
                  {photoState.detection.ranges.map((range, idx) => (
                    <div
                      key={idx}
                      className="space-y-2 rounded border border-surface-700/80 bg-surface-950/70 p-2.5 text-[11px]"
                    >
                      {photoState.detection.ranges.length > 1 && (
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
                Both photographs must be taken from the exact same stationary
                camera position and have identical dimensions.
              </p>
            </div>
          </div>
        </aside>
      </div>

      <WebcamCaptureModal
        open={captureTarget !== null}
        mode="photo"
        owner="photo"
        title={
          captureTarget === "foreground"
            ? "Capture Foreground Photo"
            : "Capture Clean Background"
        }
        subtitle={
          captureTarget === "background"
            ? "Step completely out of frame and keep the camera stationary."
            : "Position yourself with the cloak in front of the stationary camera."
        }
        onAcceptStill={handleAcceptWebcamCapture}
        onClose={() => setCaptureTarget(null)}
      />

      <AssistedDetectionModal
        open={showAssistedModal}
        studio="photo"
        onApplied={async () => {
          const next = await backendClient.getPhotoState(backendStatus.baseUrl);
          setPhotoState(next);
          if (next.can_process) {
            await runProcess(next);
          }
        }}
        onClose={() => setShowAssistedModal(false)}
      />
    </div>
  );
}
