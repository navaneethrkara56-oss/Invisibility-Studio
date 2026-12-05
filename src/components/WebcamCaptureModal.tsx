import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Camera,
  CameraOff,
  Check,
  Circle,
  Loader2,
  RotateCcw,
  Square,
  X,
} from "lucide-react";
import {
  backendClient,
  type RecordingStatus,
  type StillCaptureResult,
} from "../services/backendClient";
import { useAppStore } from "../store/appStore";

interface WebcamCaptureModalProps {
  open: boolean;
  mode: "photo" | "video";
  owner: "photo" | "video";
  title: string;
  subtitle?: string;
  onAcceptStill?: (snapshotId: string) => void | Promise<void>;
  onAcceptRecording?: () => void | Promise<void>;
  onClose: () => void;
}

export function WebcamCaptureModal({
  open,
  mode,
  owner,
  title,
  subtitle,
  onAcceptStill,
  onAcceptRecording,
  onClose,
}: WebcamCaptureModalProps) {
  const backendStatus = useAppStore((s) => s.backendStatus);
  const cameraDevices = useAppStore((s) => s.cameraDevices);
  const selectedDeviceIndex = useAppStore((s) => s.selectedDeviceIndex);
  const requestedWidth = useAppStore((s) => s.requestedWidth);
  const requestedHeight = useAppStore((s) => s.requestedHeight);
  const requestedFps = useAppStore((s) => s.requestedFps);
  const probeCameras = useAppStore((s) => s.probeCameras);

  const [deviceIdx, setDeviceIdx] = useState(selectedDeviceIndex);
  const [cameraReady, setCameraReady] = useState(false);
  const [isClaiming, setIsClaiming] = useState(false);
  const [conflictMessage, setConflictMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [useCountdown, setUseCountdown] = useState(true);
  const [countdown, setCountdown] = useState<number | null>(null);

  const [frameUrl, setFrameUrl] = useState<string | null>(null);
  const prevUrlRef = useRef<string | null>(null);

  const [snapshot, setSnapshot] = useState<StillCaptureResult | null>(null);
  const [recording, setRecording] = useState<RecordingStatus | null>(null);
  const [recordingNonce, setRecordingNonce] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const baseUrl = backendStatus.baseUrl;
  const isBackendRunning = backendStatus.state === "running";

  const claimCameraForModal = async (targetIdx: number, force = false) => {
    if (!isBackendRunning) return;
    setIsClaiming(true);
    setError(null);
    setConflictMessage(null);
    try {
      const status = await backendClient.claimCamera(baseUrl, {
        owner,
        device_index: targetIdx,
        width: requestedWidth,
        height: requestedHeight,
        fps: requestedFps,
        force,
      });
      if (!status.running) {
        setCameraReady(false);
        setError(status.error ?? "Unable to open camera.");
      } else {
        setCameraReady(true);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to claim camera.";
      if (msg.toLowerCase().includes("currently active")) {
        setConflictMessage(msg);
      } else {
        setError(msg);
      }
      setCameraReady(false);
    } finally {
      setIsClaiming(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setDeviceIdx(selectedDeviceIndex);
    setSnapshot(null);
    setRecording(null);
    setCountdown(null);
    setError(null);
    setConflictMessage(null);
    void probeCameras().then(() => claimCameraForModal(selectedDeviceIndex, false));

    return () => {
      if (isBackendRunning) {
        void backendClient.discardRecording(baseUrl);
        void backendClient.releaseCamera(baseUrl, owner);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Live preview WebSocket while modal is open and camera is claimed
  useEffect(() => {
    const clearFrame = () => {
      if (prevUrlRef.current) {
        URL.revokeObjectURL(prevUrlRef.current);
        prevUrlRef.current = null;
      }
      setFrameUrl(null);
    };

    if (!open || !isBackendRunning || !cameraReady) {
      clearFrame();
      return;
    }

    const ws = new WebSocket(backendClient.getPreviewWebSocketUrl(baseUrl));
    ws.binaryType = "blob";

    ws.onmessage = (event) => {
      if (event.data instanceof Blob) {
        const nextUrl = URL.createObjectURL(event.data);
        if (prevUrlRef.current) {
          URL.revokeObjectURL(prevUrlRef.current);
        }
        prevUrlRef.current = nextUrl;
        setFrameUrl(nextUrl);
      }
    };

    return () => {
      ws.close();
      clearFrame();
    };
  }, [open, isBackendRunning, cameraReady, baseUrl]);

  // Poll recording duration while actively recording
  useEffect(() => {
    if (!open || recording?.state !== "recording") return;
    const timer = window.setInterval(() => {
      void backendClient.getCaptureStatus(baseUrl).then((res) => {
        setRecording(res.recording);
        if (res.recording.state === "error" && res.recording.error) {
          setError(res.recording.error);
        }
      });
    }, 300);
    return () => window.clearInterval(timer);
  }, [open, recording?.state, baseUrl]);

  // Countdown timer
  useEffect(() => {
    if (countdown === null) return;
    if (!cameraReady) {
      setCountdown(null);
      return;
    }
    if (countdown === 0) {
      setCountdown(null);
      if (mode === "photo") {
        void executeStillCapture();
      } else {
        void executeStartRecording();
      }
      return;
    }
    const t = window.setTimeout(() => {
      setCountdown((c) => (c !== null ? c - 1 : null));
    }, 1000);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [countdown, cameraReady]);

  const executeStillCapture = async () => {
    setError(null);
    try {
      const res = await backendClient.captureStill(baseUrl);
      setSnapshot(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Still capture failed.");
    }
  };

  const executeStartRecording = async () => {
    setError(null);
    try {
      const rec = await backendClient.startRecording(baseUrl);
      setRecording(rec);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start recording.");
    }
  };

  const handleTriggerPrimary = () => {
    if (useCountdown) {
      setCountdown(3);
    } else if (mode === "photo") {
      void executeStillCapture();
    } else {
      void executeStartRecording();
    }
  };

  const handleStopRecording = async () => {
    try {
      const rec = await backendClient.stopRecording(baseUrl);
      setRecording(rec);
      setRecordingNonce((n) => n + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to stop recording.");
    }
  };

  const handleRetake = async () => {
    if (snapshot) {
      await backendClient.discardStill(baseUrl, snapshot.snapshot_id);
      setSnapshot(null);
    }
    if (recording) {
      await backendClient.discardRecording(baseUrl);
      setRecording(null);
    }
    setError(null);
  };

  const handleAccept = async () => {
    setIsSubmitting(true);
    setError(null);
    try {
      if (mode === "photo" && snapshot && onAcceptStill) {
        await onAcceptStill(snapshot.snapshot_id);
        setSnapshot(null);
      } else if (mode === "video" && recording?.state === "recorded" && onAcceptRecording) {
        await onAcceptRecording();
        setRecording(null);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to use captured media.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCancel = async () => {
    setCountdown(null);
    if (snapshot) {
      await backendClient.discardStill(baseUrl, snapshot.snapshot_id);
    }
    if (recording) {
      await backendClient.discardRecording(baseUrl);
    }
    onClose();
  };

  if (!open) return null;

  const isRecording = recording?.state === "recording";
  const hasRecordedClip = recording?.state === "recorded";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="flex w-full max-w-3xl flex-col overflow-hidden rounded-lg border border-surface-700 bg-surface-900 shadow-2xl">
        <header className="flex items-center justify-between border-b border-surface-700/80 px-5 py-3.5">
          <div>
            <h2 className="text-base font-semibold text-zinc-100">{title}</h2>
            {subtitle && (
              <p className="text-xs text-zinc-400">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={() => void handleCancel()}
            className="rounded p-1 text-zinc-400 hover:bg-surface-800 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="space-y-4 p-5">
          {conflictMessage && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
              <span>{conflictMessage}</span>
              <button
                type="button"
                onClick={() => void claimCameraForModal(deviceIdx, true)}
                className="rounded bg-amber-500/20 px-3 py-1 font-medium text-amber-100 hover:bg-amber-500/30"
              >
                Switch Camera Here
              </button>
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2 rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2">
              <label htmlFor="modal-camera-select" className="text-zinc-400">
                Camera:
              </label>
              <select
                id="modal-camera-select"
                disabled={isClaiming || isRecording || Boolean(snapshot) || hasRecordedClip}
                value={deviceIdx}
                onChange={(e) => {
                  const nextIdx = Number(e.target.value);
                  setDeviceIdx(nextIdx);
                  void claimCameraForModal(nextIdx, false);
                }}
                className="rounded border border-surface-700 bg-surface-950 px-2.5 py-1 text-zinc-200 disabled:opacity-50"
              >
                {cameraDevices.length === 0 ? (
                  <option value={0}>No camera detected</option>
                ) : (
                  cameraDevices.map((d) => (
                    <option key={d.index} value={d.index}>
                      {d.name} ({d.backend})
                    </option>
                  ))
                )}
              </select>
            </div>

            <label className="inline-flex items-center gap-2 text-zinc-300">
              <input
                type="checkbox"
                checked={useCountdown}
                disabled={isRecording || countdown !== null}
                onChange={(e) => setUseCountdown(e.target.checked)}
                className="accent-accent-500"
              />
              <span>3-second countdown</span>
            </label>
          </div>

          <div className="relative flex h-[360px] items-center justify-center overflow-hidden rounded-lg border border-surface-700/80 bg-surface-950">
            {countdown !== null && (
              <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-surface-950/75">
                <div className="text-5xl font-semibold tabular-nums text-zinc-100">
                  {countdown > 0 ? countdown : "Ready"}
                </div>
                <button
                  type="button"
                  onClick={() => setCountdown(null)}
                  className="rounded border border-surface-600 bg-surface-800 px-3 py-1 text-xs text-zinc-200 hover:bg-surface-700"
                >
                  Cancel Countdown
                </button>
              </div>
            )}

            {isRecording && (
              <div className="absolute top-3 left-3 z-10 inline-flex items-center gap-2 rounded border border-rose-500/40 bg-surface-900/90 px-2.5 py-1 text-xs font-medium text-rose-200">
                <span className="h-2 w-2 rounded-full bg-rose-500 animate-pulse" />
                <span>REC {recording.duration_seconds.toFixed(1)}s</span>
              </div>
            )}

            {isClaiming ? (
              <div className="flex items-center gap-2 text-xs text-zinc-400">
                <Loader2 className="h-5 w-5 animate-spin text-accent-500" />
                <span>Connecting to webcam...</span>
              </div>
            ) : snapshot ? (
              <img
                src={backendClient.getStillPreviewUrl(baseUrl, snapshot.snapshot_id)}
                alt="Captured still preview"
                className="max-h-full max-w-full object-contain"
              />
            ) : hasRecordedClip ? (
              <video
                key={recordingNonce}
                src={backendClient.getRecordingPreviewUrl(baseUrl, recordingNonce)}
                controls
                className="max-h-full max-w-full object-contain"
              />
            ) : cameraReady && frameUrl ? (
              <img
                src={frameUrl}
                alt="Live camera feed"
                className="max-h-full max-w-full object-contain"
              />
            ) : (
              <div className="space-y-2 text-center">
                <CameraOff className="mx-auto h-9 w-9 text-zinc-600" />
                <div className="text-xs text-zinc-400">
                  {conflictMessage
                    ? "Camera is currently in use by another studio."
                    : "Webcam preview unavailable."}
                </div>
              </div>
            )}
          </div>
        </div>

        <footer className="flex items-center justify-between border-t border-surface-700/80 px-5 py-3.5">
          <button
            type="button"
            onClick={() => void handleCancel()}
            className="rounded-md border border-surface-700 bg-surface-850 px-3.5 py-1.5 text-xs font-medium text-zinc-300 hover:bg-surface-800"
          >
            Cancel
          </button>

          <div className="flex items-center gap-2">
            {mode === "photo" ? (
              snapshot ? (
                <>
                  <button
                    type="button"
                    onClick={() => void handleRetake()}
                    className="inline-flex items-center gap-1.5 rounded-md border border-surface-600 bg-surface-800 px-3.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-surface-700"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Retake</span>
                  </button>
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => void handleAccept()}
                    className="inline-flex items-center gap-1.5 rounded-md bg-accent-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-accent-500 disabled:opacity-50"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>Use Photo</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={!cameraReady || countdown !== null}
                  onClick={handleTriggerPrimary}
                  className="inline-flex items-center gap-1.5 rounded-md bg-accent-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-accent-500 disabled:opacity-40"
                >
                  <Camera className="h-3.5 w-3.5" />
                  <span>Capture Photo</span>
                </button>
              )
            ) : isRecording ? (
              <button
                type="button"
                onClick={() => void handleStopRecording()}
                className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/20 px-4 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-500/30"
              >
                <Square className="h-3.5 w-3.5" />
                <span>Stop Recording</span>
              </button>
            ) : hasRecordedClip ? (
              <>
                <button
                  type="button"
                  onClick={() => void handleRetake()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-surface-600 bg-surface-800 px-3.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-surface-700"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Discard &amp; Record Again</span>
                </button>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => void handleAccept()}
                  className="inline-flex items-center gap-1.5 rounded-md bg-accent-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-accent-500 disabled:opacity-50"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>Use Recording</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={!cameraReady || countdown !== null}
                onClick={handleTriggerPrimary}
                className="inline-flex items-center gap-1.5 rounded-md bg-accent-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-accent-500 disabled:opacity-40"
              >
                <Circle className="h-3.5 w-3.5 fill-current" />
                <span>Start Recording</span>
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}
