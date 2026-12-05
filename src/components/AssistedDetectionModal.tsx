import { useEffect, useRef, useState, type MouseEvent } from "react";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Loader2,
  RotateCcw,
  Save,
  Sparkles,
  SquareDashedMousePointer,
  Trash2,
  X,
} from "lucide-react";
import {
  backendClient,
  type EstimatedProfile,
  type HSVRange,
  type SampleRegion,
  type StudioTarget,
} from "../services/backendClient";
import { useAppStore } from "../store/appStore";
import {
  computeContainedImageRect,
  previewRectToOriginalRegion,
  type PreviewRect,
} from "../utils/previewCoordinates";

interface AssistedDetectionModalProps {
  open: boolean;
  studio: StudioTarget;
  videoFrameIndex?: number;
  onApplied: () => void | Promise<void>;
  onClose: () => void;
}

interface DrawBox {
  id: string;
  rect: PreviewRect; // Container-relative px
}

const KERNEL_OPTIONS = [3, 5, 7, 9, 11];

export function AssistedDetectionModal({
  open,
  studio,
  videoFrameIndex,
  onApplied,
  onClose,
}: AssistedDetectionModalProps) {
  const backendStatus = useAppStore((s) => s.backendStatus);
  const fetchSavedProfiles = useAppStore((s) => s.fetchSavedProfiles);
  const baseUrl = backendStatus.baseUrl;
  const isBackendRunning = backendStatus.state === "running";

  const containerRef = useRef<HTMLDivElement | null>(null);
  const [originalSize, setOriginalSize] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [frozenNonce, setFrozenNonce] = useState(0);
  const [isFreezing, setIsFreezing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [boxes, setBoxes] = useState<DrawBox[]>([]);
  const [selectedBoxId, setSelectedBoxId] = useState<string | null>(null);
  const [dragState, setDragState] = useState<{
    kind: "draw" | "move" | "resize";
    boxId: string;
    startX: number;
    startY: number;
    origRect: PreviewRect;
  } | null>(null);

  const [isEstimating, setIsEstimating] = useState(false);
  const [estimated, setEstimated] = useState<EstimatedProfile | null>(null);
  const [editedRanges, setEditedRanges] = useState<HSVRange[]>([]);
  const [sensitivity, setSensitivity] = useState(50);
  const [noiseRemoval, setNoiseRemoval] = useState(2);
  const [kernelSize, setKernelSize] = useState(5);
  const [edgeFeather, setEdgeFeather] = useState(0);

  const [previewMode, setPreviewMode] = useState<"overlay" | "mask">("overlay");
  const [maskPreviewUrl, setMaskPreviewUrl] = useState<string | null>(null);
  const prevMaskUrlRef = useRef<string | null>(null);

  const [profileName, setProfileName] = useState("");
  const [overwritePending, setOverwritePending] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isApplying, setIsApplying] = useState(false);

  useEffect(() => {
    if (!open || !isBackendRunning) return;
    setError(null);
    setBoxes([]);
    setSelectedBoxId(null);
    setEstimated(null);
    setSaveSuccess(null);
    setProfileName("");
    setOverwritePending(false);
    setIsFreezing(true);

    void backendClient
      .freezeStudioFrame(baseUrl, studio, videoFrameIndex)
      .then((res) => {
        setOriginalSize({ width: res.width, height: res.height });
        setFrozenNonce((n) => n + 1);
      })
      .catch((err) => {
        setError(
          err instanceof Error ? err.message : "Failed to freeze preview frame."
        );
      })
      .finally(() => setIsFreezing(false));

    return () => {
      if (prevMaskUrlRef.current) {
        URL.revokeObjectURL(prevMaskUrlRef.current);
        prevMaskUrlRef.current = null;
      }
      setMaskPreviewUrl(null);
      void backendClient.clearFrozenFrame(baseUrl, studio);
    };
  }, [open, isBackendRunning, baseUrl, studio, videoFrameIndex]);

  // Update live mask preview in editor whenever sliders change
  useEffect(() => {
    if (!open || !isBackendRunning || !estimated || editedRanges.length === 0) {
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void backendClient
        .previewProfileMask(baseUrl, {
          studio,
          ranges: editedRanges,
          sensitivity,
          noise_removal: noiseRemoval,
          kernel_size: kernelSize,
          edge_feather: edgeFeather,
          mode: previewMode,
        })
        .then((blob) => {
          if (cancelled) return;
          const url = URL.createObjectURL(blob);
          if (prevMaskUrlRef.current) {
            URL.revokeObjectURL(prevMaskUrlRef.current);
          }
          prevMaskUrlRef.current = url;
          setMaskPreviewUrl(url);
        })
        .catch(() => {});
    }, 80);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    open,
    isBackendRunning,
    estimated,
    baseUrl,
    studio,
    editedRanges,
    sensitivity,
    noiseRemoval,
    kernelSize,
    edgeFeather,
    previewMode,
  ]);

  const getLocalPoint = (event: MouseEvent<HTMLDivElement>) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0, width: 0, height: 0 };
    return {
      x: Math.max(0, Math.min(rect.width, event.clientX - rect.left)),
      y: Math.max(0, Math.min(rect.height, event.clientY - rect.top)),
      width: rect.width,
      height: rect.height,
    };
  };

  const handleMouseDown = (event: MouseEvent<HTMLDivElement>) => {
    if (estimated || !originalSize) return;
    const pt = getLocalPoint(event);
    const id = `box-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;
    const initial: PreviewRect = { x: pt.x, y: pt.y, width: 0, height: 0 };
    setBoxes((prev) => [...prev, { id, rect: initial }]);
    setSelectedBoxId(id);
    setDragState({
      kind: "draw",
      boxId: id,
      startX: pt.x,
      startY: pt.y,
      origRect: initial,
    });
  };

  const handleMouseMove = (event: MouseEvent<HTMLDivElement>) => {
    if (!dragState) return;
    const pt = getLocalPoint(event);
    const dx = pt.x - dragState.startX;
    const dy = pt.y - dragState.startY;

    setBoxes((prev) =>
      prev.map((b) => {
        if (b.id !== dragState.boxId) return b;
        if (dragState.kind === "draw") {
          const x = Math.min(dragState.startX, pt.x);
          const y = Math.min(dragState.startY, pt.y);
          const width = Math.abs(pt.x - dragState.startX);
          const height = Math.abs(pt.y - dragState.startY);
          return { ...b, rect: { x, y, width, height } };
        }
        if (dragState.kind === "move") {
          const nx = Math.max(
            0,
            Math.min(pt.width - dragState.origRect.width, dragState.origRect.x + dx)
          );
          const ny = Math.max(
            0,
            Math.min(pt.height - dragState.origRect.height, dragState.origRect.y + dy)
          );
          return { ...b, rect: { ...dragState.origRect, x: nx, y: ny } };
        }
        // resize from bottom-right
        const nw = Math.max(
          8,
          Math.min(pt.width - dragState.origRect.x, dragState.origRect.width + dx)
        );
        const nh = Math.max(
          8,
          Math.min(pt.height - dragState.origRect.y, dragState.origRect.height + dy)
        );
        return { ...b, rect: { ...dragState.origRect, width: nw, height: nh } };
      })
    );
  };

  const handleMouseUp = () => {
    if (!dragState) return;
    setBoxes((prev) =>
      prev.filter((b) => b.rect.width >= 6 && b.rect.height >= 6)
    );
    setDragState(null);
  };

  const computeOriginalRegions = (): SampleRegion[] => {
    if (!originalSize || !containerRef.current) return [];
    const cRect = containerRef.current.getBoundingClientRect();
    const contained = computeContainedImageRect(
      cRect.width,
      cRect.height,
      originalSize.width,
      originalSize.height
    );
    const regions: SampleRegion[] = [];
    for (const box of boxes) {
      const converted = previewRectToOriginalRegion(
        box.rect,
        contained,
        originalSize.width,
        originalSize.height
      );
      if (converted) {
        regions.push(converted);
      }
    }
    return regions;
  };

  const handleGenerateProfile = async () => {
    const regions = computeOriginalRegions();
    if (regions.length === 0) {
      setError(
        "Draw at least one rectangle over your cloak material inside the image."
      );
      return;
    }

    setError(null);
    setIsEstimating(true);
    try {
      const result = await backendClient.estimateProfile(
        baseUrl,
        studio,
        regions
      );
      setEstimated(result);
      setEditedRanges(result.ranges.map((r) => ({ ...r })));
      setSensitivity(result.sensitivity);
      setNoiseRemoval(result.noise_removal);
      setKernelSize(result.kernel_size);
      setEdgeFeather(result.edge_feather);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to estimate colour profile."
      );
    } finally {
      setIsEstimating(false);
    }
  };

  const handleResetAdjustments = () => {
    if (!estimated) return;
    setEditedRanges(estimated.ranges.map((r) => ({ ...r })));
    setSensitivity(estimated.sensitivity);
    setNoiseRemoval(estimated.noise_removal);
    setKernelSize(estimated.kernel_size);
    setEdgeFeather(estimated.edge_feather);
  };

  const handleRangeChange = (
    idx: number,
    field: keyof HSVRange,
    value: number
  ) => {
    setEditedRanges((prev) =>
      prev.map((r, i) => {
        if (i !== idx) return r;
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
      })
    );
  };

  const handleApplyProfile = async () => {
    if (!isBackendRunning || editedRanges.length === 0) return;
    setError(null);
    setIsApplying(true);
    try {
      await backendClient.applyProfileToStudio(baseUrl, {
        studio,
        ranges: editedRanges,
        sensitivity,
        noise_removal: noiseRemoval,
        kernel_size: kernelSize,
        edge_feather: edgeFeather,
        min_component_area: estimated?.min_component_area ?? 150,
        min_area_ratio_percent: estimated?.min_area_ratio_percent ?? 0,
        spatial_filtering_enabled: estimated?.spatial_filtering_enabled ?? true,
        lighting_baseline: estimated?.lighting_baseline ?? null,
      });
      await onApplied();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to apply profile.");
    } finally {
      setIsApplying(false);
    }
  };

  const handleSaveProfile = async (overwrite = false) => {
    const clean = profileName.trim();
    if (!clean) {
      setError("Enter a name before saving the profile.");
      return;
    }
    setError(null);
    setSaveSuccess(null);
    setIsSaving(true);
    try {
      const saved = await backendClient.saveProfile(baseUrl, {
        name: clean,
        ranges: editedRanges,
        sensitivity,
        noise_removal: noiseRemoval,
        kernel_size: kernelSize,
        edge_feather: edgeFeather,
        min_component_area: estimated?.min_component_area ?? 150,
        min_area_ratio_percent: estimated?.min_area_ratio_percent ?? 0,
        spatial_filtering_enabled: estimated?.spatial_filtering_enabled ?? true,
        lighting_baseline: estimated?.lighting_baseline ?? null,
        overwrite,
      });
      setOverwritePending(false);
      setSaveSuccess(`Saved profile "${saved.name}".`);
      await fetchSavedProfiles();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to save profile.";
      if (msg.toLowerCase().includes("already exists")) {
        setOverwritePending(true);
      } else {
        setError(msg);
      }
    } finally {
      setIsSaving(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-lg border border-surface-700 bg-surface-900 shadow-2xl">
        <header className="flex items-center justify-between border-b border-surface-700/80 px-5 py-3.5">
          <div>
            <h2 className="text-base font-semibold text-zinc-100">
              Assisted Cloak Detection
            </h2>
            <p className="text-xs text-zinc-400">
              {estimated
                ? "Review and fine-tune the generated HSV colour profile, then apply or save it."
                : "Draw one or more rectangles over your cloak material to estimate its HSV colour profile."}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-zinc-400 hover:bg-surface-800 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-5 space-y-4">
          {error && (
            <div className="flex items-start gap-2 rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>{error}</span>
            </div>
          )}

          {saveSuccess && (
            <div className="flex items-start gap-2 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              <span>{saveSuccess}</span>
            </div>
          )}

          {overwritePending && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
              <span>
                A profile named &ldquo;{profileName.trim()}&rdquo; already exists.
                Overwrite it?
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setOverwritePending(false)}
                  className="rounded border border-surface-600 bg-surface-800 px-2.5 py-1 text-zinc-200 hover:bg-surface-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveProfile(true)}
                  className="rounded bg-amber-600 px-2.5 py-1 font-medium text-white hover:bg-amber-500"
                >
                  Overwrite
                </button>
              </div>
            </div>
          )}

          {!estimated ? (
            <div className="grid gap-4 lg:grid-cols-[1fr_270px]">
              <div
                ref={containerRef}
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseUp={handleMouseUp}
                onMouseLeave={handleMouseUp}
                className="relative flex h-[430px] select-none items-center justify-center overflow-hidden rounded-lg border border-surface-700/80 bg-surface-950 cursor-crosshair"
              >
                {isFreezing ? (
                  <div className="flex items-center gap-2 text-xs text-zinc-400">
                    <Loader2 className="h-5 w-5 animate-spin text-accent-500" />
                    <span>Freezing frame for sampling...</span>
                  </div>
                ) : originalSize ? (
                  <img
                    src={backendClient.getFrozenFrameUrl(
                      baseUrl,
                      studio,
                      frozenNonce
                    )}
                    alt="Frozen frame for assisted detection"
                    draggable={false}
                    className="pointer-events-none h-full w-full object-contain"
                  />
                ) : null}

                {boxes.map((box, index) => {
                  const isSelected = box.id === selectedBoxId;
                  return (
                    <div
                      key={box.id}
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        const pt = getLocalPoint(e);
                        setSelectedBoxId(box.id);
                        setDragState({
                          kind: "move",
                          boxId: box.id,
                          startX: pt.x,
                          startY: pt.y,
                          origRect: box.rect,
                        });
                      }}
                      style={{
                        left: box.rect.x,
                        top: box.rect.y,
                        width: box.rect.width,
                        height: box.rect.height,
                      }}
                      className={`absolute border-2 ${
                        isSelected
                          ? "border-accent-500 bg-accent-500/15"
                          : "border-emerald-400 bg-emerald-400/10"
                      } cursor-move`}
                    >
                      <span className="absolute -top-5 left-0 rounded bg-surface-900/90 px-1.5 py-0.5 font-mono text-[10px] text-zinc-200">
                        #{index + 1}
                      </span>
                      <div
                        onMouseDown={(e) => {
                          e.stopPropagation();
                          const pt = getLocalPoint(e);
                          setSelectedBoxId(box.id);
                          setDragState({
                            kind: "resize",
                            boxId: box.id,
                            startX: pt.x,
                            startY: pt.y,
                            origRect: box.rect,
                          });
                        }}
                        className="absolute -right-1.5 -bottom-1.5 h-3 w-3 cursor-nwse-resize rounded-sm border border-surface-950 bg-zinc-100"
                      />
                    </div>
                  );
                })}
              </div>

              <aside className="flex flex-col justify-between gap-4 rounded-lg border border-surface-700/80 bg-surface-950/60 p-4">
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-400">
                      <SquareDashedMousePointer className="h-3.5 w-3.5" />
                      <span>Sampling Regions</span>
                    </span>
                    {boxes.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setBoxes([])}
                        className="text-[11px] text-zinc-400 hover:text-zinc-200"
                      >
                        Clear All
                      </button>
                    )}
                  </div>

                  <p className="text-xs leading-relaxed text-zinc-400">
                    Click and drag on the frozen image to add sampling
                    rectangles. Detection still runs across the entire frame.
                  </p>

                  {boxes.length === 0 ? (
                    <div className="rounded border border-dashed border-surface-700 p-3 text-center text-xs text-zinc-500">
                      No regions selected yet.
                    </div>
                  ) : (
                    <ul className="max-h-56 space-y-1.5 overflow-y-auto">
                      {boxes.map((box, index) => (
                        <li
                          key={box.id}
                          className="flex items-center justify-between rounded border border-surface-700/80 bg-surface-900 px-2.5 py-1.5 text-xs"
                        >
                          <span className="font-mono text-zinc-300">
                            Region #{index + 1} ({Math.round(box.rect.width)}x
                            {Math.round(box.rect.height)})
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setBoxes((prev) =>
                                prev.filter((b) => b.id !== box.id)
                              )
                            }
                            className="text-zinc-500 hover:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {originalSize && (
                  <div className="border-t border-surface-800 pt-2 text-[11px] text-zinc-500">
                    Frame: {originalSize.width} x {originalSize.height} px
                  </div>
                )}
              </aside>
            </div>
          ) : (
            <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
              <div className="flex flex-col overflow-hidden rounded-lg border border-surface-700/80 bg-surface-950">
                <div className="flex items-center justify-between border-b border-surface-700/80 bg-surface-900 px-4 py-2 text-xs">
                  <div className="inline-flex rounded border border-surface-700 bg-surface-950 p-0.5">
                    {(["overlay", "mask"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setPreviewMode(m)}
                        className={`rounded px-2.5 py-1 text-xs font-medium ${
                          previewMode === m
                            ? "bg-surface-800 text-zinc-100"
                            : "text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        {m === "overlay" ? "Detection Overlay" : "Cloak Mask"}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-zinc-400">
                      Samples:{" "}
                      <span className="font-mono text-zinc-200">
                        {estimated.reliable_count}
                      </span>
                    </span>
                    <span
                      className={`rounded border px-2 py-0.5 text-[11px] font-medium capitalize ${
                        estimated.confidence_label === "high"
                          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                          : estimated.confidence_label === "medium"
                            ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
                            : "border-rose-500/30 bg-rose-500/10 text-rose-300"
                      }`}
                    >
                      {estimated.confidence_label} confidence (
                      {Math.round(estimated.confidence * 100)}%)
                    </span>
                  </div>
                </div>

                <div className="flex h-[390px] items-center justify-center p-3">
                  {maskPreviewUrl ? (
                    <img
                      src={maskPreviewUrl}
                      alt="Generated profile mask preview"
                      className="max-h-full max-w-full rounded object-contain"
                    />
                  ) : (
                    <Loader2 className="h-6 w-6 animate-spin text-accent-500" />
                  )}
                </div>
              </div>

              <aside className="flex flex-col gap-3.5 overflow-y-auto pr-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                    Generated Profile
                  </span>
                  <button
                    type="button"
                    onClick={handleResetAdjustments}
                    className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-200"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>Reset Adjustments</span>
                  </button>
                </div>

                <div className="space-y-2.5">
                  {editedRanges.map((range, idx) => (
                    <div
                      key={idx}
                      className="space-y-2 rounded border border-surface-700/80 bg-surface-950/70 p-3 text-[11px]"
                    >
                      {editedRanges.length > 1 && (
                        <div className="font-medium text-zinc-300">
                          Wrapped Hue Band {idx + 1}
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
                              handleRangeChange(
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

                <div className="space-y-2 rounded border border-surface-700/80 bg-surface-950/70 p-3 text-xs">
                  <div className="space-y-1">
                    <div className="flex justify-between">
                      <span className="text-zinc-400">Sensitivity</span>
                      <span className="font-mono text-zinc-200">
                        {sensitivity}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={sensitivity}
                      onChange={(e) => setSensitivity(Number(e.target.value))}
                      className="w-full accent-accent-500"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between">
                      <span className="text-zinc-400">Noise Removal</span>
                      <span className="font-mono text-zinc-200">
                        {noiseRemoval}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={5}
                      value={noiseRemoval}
                      onChange={(e) => setNoiseRemoval(Number(e.target.value))}
                      className="w-full accent-accent-500"
                    />
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="text-zinc-400">Kernel Size</span>
                    <select
                      value={kernelSize}
                      onChange={(e) => setKernelSize(Number(e.target.value))}
                      className="rounded border border-surface-700 bg-surface-900 px-2 py-1 text-xs text-zinc-200"
                    >
                      {KERNEL_OPTIONS.map((k) => (
                        <option key={k} value={k}>
                          {k} x {k} px
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between">
                      <span className="text-zinc-400">Edge Feathering</span>
                      <span className="font-mono text-zinc-200">
                        {edgeFeather}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={15}
                      value={edgeFeather}
                      onChange={(e) => setEdgeFeather(Number(e.target.value))}
                      className="w-full accent-accent-500"
                    />
                  </div>
                </div>

                <div className="space-y-2 rounded border border-surface-700/80 bg-surface-950/70 p-3">
                  <div className="text-xs font-medium text-zinc-300">
                    Save Profile Locally (Optional)
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="e.g. Green Cloak Indoor"
                      value={profileName}
                      onChange={(e) => {
                        setProfileName(e.target.value);
                        setOverwritePending(false);
                      }}
                      className="min-w-0 flex-1 rounded border border-surface-700 bg-surface-900 px-2.5 py-1 text-xs text-zinc-100 placeholder:text-zinc-500"
                    />
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => void handleSaveProfile(false)}
                      className="inline-flex items-center gap-1 rounded border border-surface-600 bg-surface-800 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-surface-700 disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" />
                      <span>Save Profile</span>
                    </button>
                  </div>
                </div>
              </aside>
            </div>
          )}
        </div>

        <footer className="flex items-center justify-between border-t border-surface-700/80 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-surface-700 bg-surface-850 px-3.5 py-1.5 text-xs font-medium text-zinc-300 hover:bg-surface-800"
            >
              Cancel
            </button>
            {estimated && (
              <button
                type="button"
                onClick={() => {
                  setEstimated(null);
                  setSaveSuccess(null);
                  setOverwritePending(false);
                }}
                className="inline-flex items-center gap-1 rounded-md border border-surface-700 bg-surface-850 px-3 py-1.5 text-xs font-medium text-zinc-300 hover:bg-surface-800"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Reselect Regions</span>
              </button>
            )}
          </div>

          {!estimated ? (
            <button
              type="button"
              disabled={isFreezing || isEstimating || boxes.length === 0}
              onClick={() => void handleGenerateProfile()}
              className="inline-flex items-center gap-1.5 rounded-md bg-accent-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-accent-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {isEstimating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              <span>{isEstimating ? "Estimating..." : "Generate Profile"}</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={isApplying}
              onClick={() => void handleApplyProfile()}
              className="inline-flex items-center gap-1.5 rounded-md bg-accent-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-accent-500 disabled:opacity-50"
            >
              <Check className="h-3.5 w-3.5" />
              <span>{isApplying ? "Applying..." : "Apply Profile"}</span>
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}

