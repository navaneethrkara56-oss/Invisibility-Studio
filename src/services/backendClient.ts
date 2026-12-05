export interface BackendHealth {
  status: string;
  service: string;
  version: string;
  uptime_seconds: number;
  python_version: string;
  opencv_version: string;
  numpy_version: string;
}

export interface CameraDevice {
  index: number;
  name: string;
  backend: string;
}

export interface CameraStatus {
  available: boolean;
  running: boolean;
  device_index: number | null;
  owner: string | null;
  width: number;
  height: number;
  requested_width: number;
  requested_height: number;
  requested_fps: number;
  reported_fps: number;
  capture_fps: number;
  fps: number;
  fallback_notice: string | null;
  error: string | null;
}

export interface CameraDevicesResponse {
  devices: CameraDevice[];
  available: boolean;
  status: CameraStatus;
}

export interface CameraConfigPayload {
  device_index: number;
  width: number;
  height: number;
  fps: number;
}

export type ColorPreset =
  | "red"
  | "green"
  | "blue"
  | "yellow"
  | "magenta"
  | "cyan"
  | "custom";

export type PreviewMode = "original" | "mask" | "overlay" | "invisibility";

export interface HSVRange {
  h_min: number;
  h_max: number;
  s_min: number;
  s_max: number;
  v_min: number;
  v_max: number;
}

export interface CalibrationStatus {
  calibrated: boolean;
  width: number;
  height: number;
  device_index: number | null;
  stability_score: number | null;
  captured_at: string | null;
  error: string | null;
}

export interface ProcessingStatus {
  processing_fps: number;
  detection_fps: number;
  compositing_fps: number;
  cloak_detected: boolean;
  coverage_percent: number;
}

export interface LiveRecordingStatus {
  state: "idle" | "recording" | "recorded" | "error";
  width: number;
  height: number;
  fps: number;
  frame_count: number;
  dropped_frames: number;
  duration_seconds: number;
  file_size_bytes: number;
  error: string | null;
}

export interface InterferenceAnalysis {
  component_count: number;
  raw_component_count: number;
  removed_component_count: number;
  isolated_small_count: number;
  disconnected_significant_count: number;
  coverage_percent: number;
  effective_min_area: number;
  interference_warning: boolean;
  interference_message: string | null;
}

export interface LightingStatus {
  has_baseline: boolean;
  warning_active: boolean;
  message: string | null;
  luma_delta: number;
  color_shift: number;
  baseline_luma: number | null;
  current_luma: number | null;
}

export interface ProcessingState {
  preview_mode: PreviewMode;
  effect_active: boolean;
  detection: {
    preset: ColorPreset;
    ranges: HSVRange[];
    sensitivity: number;
  };
  refinement: {
    noise_removal: number;
    kernel_size: number;
    edge_feather: number;
    min_component_area: number;
    min_area_ratio_percent: number;
    spatial_filtering_enabled: boolean;
  };
  calibration: CalibrationStatus;
  status: ProcessingStatus;
  interference: InterferenceAnalysis;
  lighting: LightingStatus;
  recording: LiveRecordingStatus;
}

export interface ProcessingConfigUpdate {
  preset?: ColorPreset;
  ranges?: HSVRange[];
  sensitivity?: number;
  noise_removal?: number;
  kernel_size?: number;
  edge_feather?: number;
  min_component_area?: number;
  min_area_ratio_percent?: number;
  spatial_filtering_enabled?: boolean;
  preview_mode?: PreviewMode;
}

export interface PhotoImageInfo {
  loaded: boolean;
  path: string;
  filename: string;
  width: number;
  height: number;
  version: number;
}

export interface PhotoState {
  foreground: PhotoImageInfo | null;
  background: PhotoImageInfo | null;
  dimensions_match: boolean;
  dimension_error: string | null;
  can_process: boolean;
  has_result: boolean;
  preview_mode: PreviewMode;
  detection: {
    preset: ColorPreset;
    ranges: HSVRange[];
    sensitivity: number;
  };
  refinement: {
    noise_removal: number;
    kernel_size: number;
    edge_feather: number;
    min_component_area: number;
    min_area_ratio_percent: number;
    spatial_filtering_enabled: boolean;
  };
  status: {
    cloak_detected: boolean;
    coverage_percent: number;
  };
  interference: InterferenceAnalysis;
}

export interface PhotoExportResult {
  output_path: string;
  format: "png" | "jpeg";
  width: number;
  height: number;
  file_size_bytes: number;
}

export interface StillCaptureResult {
  snapshot_id: string;
  width: number;
  height: number;
}

export interface RecordingStatus {
  state: "idle" | "recording" | "recorded" | "error";
  file_path: string | null;
  width: number;
  height: number;
  fps: number;
  frame_count: number;
  duration_seconds: number;
  error: string | null;
}

export interface VideoInfo {
  loaded: boolean;
  path: string;
  filename: string;
  source_type: "upload" | "webcam";
  version: number;
  width: number;
  height: number;
  fps: number;
  duration_seconds: number;
  frame_count: number;
  has_audio: boolean;
  file_size_bytes: number;
}

export interface VideoExportStatus {
  status: "idle" | "exporting" | "completed" | "cancelled" | "error";
  current_frame: number;
  total_frames: number;
  percent: number;
  output_path: string | null;
  error: string | null;
}

export interface VideoState {
  video: VideoInfo | null;
  background: PhotoImageInfo | null;
  dimensions_match: boolean;
  dimension_error: string | null;
  can_process: boolean;
  preview_mode: PreviewMode;
  detection: {
    preset: ColorPreset;
    ranges: HSVRange[];
    sensitivity: number;
  };
  refinement: {
    noise_removal: number;
    kernel_size: number;
    edge_feather: number;
    min_component_area: number;
    min_area_ratio_percent: number;
    spatial_filtering_enabled: boolean;
  };
  interference: InterferenceAnalysis;
  lighting: LightingStatus;
  export: VideoExportStatus;
}

export type StudioTarget = "live" | "photo" | "video";

export interface SampleRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface EstimatedProfile {
  saved: boolean;
  studio: StudioTarget;
  ranges: HSVRange[];
  sensitivity: number;
  noise_removal: number;
  kernel_size: number;
  edge_feather: number;
  min_component_area: number;
  min_area_ratio_percent: number;
  spatial_filtering_enabled: boolean;
  lighting_baseline?: Record<string, unknown> | null;
  sample_count: number;
  reliable_count: number;
  inlier_count: number;
  confidence: number;
  confidence_label: "high" | "medium" | "low";
  circular_hue_center: number;
}

export interface SavedColorProfile {
  id: string;
  name: string;
  schema_version: number;
  ranges: HSVRange[];
  sensitivity: number;
  noise_removal: number;
  kernel_size: number;
  edge_feather: number;
  min_component_area: number;
  min_area_ratio_percent: number;
  spatial_filtering_enabled: boolean;
  lighting_baseline?: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

export interface AppSettings {
  schema_version: number;
  general: {
    startup_workspace: "home" | "live" | "photo" | "video";
    confirm_destructive_actions: boolean;
    default_export_dir: string | null;
  };
  detection: {
    default_preset: ColorPreset;
    default_ranges: HSVRange[];
    default_sensitivity: number;
    default_noise_removal: number;
    default_kernel_size: number;
    default_edge_feather: number;
  };
  camera: {
    preferred_device_index: number;
    preferred_width: number;
    preferred_height: number;
    preferred_fps: number;
  };
  processing: {
    default_spatial_filtering_enabled: boolean;
    default_min_component_area: number;
    default_min_area_ratio_percent: number;
    lighting_monitoring_enabled: boolean;
    lighting_luma_threshold: number;
    lighting_confirm_frames: number;
  };
  appearance: {
    theme: "dark";
  };
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!response.ok) {
    let detail = `HTTP ${response.status} from ${url}`;
    try {
      const errBody = (await response.json()) as { detail?: string };
      if (errBody?.detail) {
        detail = errBody.detail;
      }
    } catch {
      // Ignore JSON parse error on non-JSON error body.
    }
    throw new Error(detail);
  }
  return (await response.json()) as T;
}

export const backendClient = {
  getHealth(baseUrl: string): Promise<BackendHealth> {
    return fetchJson<BackendHealth>(`${baseUrl}/health`);
  },

  listCameraDevices(baseUrl: string): Promise<CameraDevicesResponse> {
    return fetchJson<CameraDevicesResponse>(`${baseUrl}/camera/devices`);
  },

  getCameraStatus(baseUrl: string): Promise<CameraStatus> {
    return fetchJson<CameraStatus>(`${baseUrl}/camera/status`);
  },

  startCamera(
    baseUrl: string,
    payload: CameraConfigPayload
  ): Promise<CameraStatus> {
    return fetchJson<CameraStatus>(`${baseUrl}/camera/start`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  configureCamera(
    baseUrl: string,
    payload: CameraConfigPayload
  ): Promise<CameraStatus> {
    return fetchJson<CameraStatus>(`${baseUrl}/camera/configure`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  stopCamera(baseUrl: string): Promise<CameraStatus> {
    return fetchJson<CameraStatus>(`${baseUrl}/camera/stop`, {
      method: "POST",
    });
  },

  getPreviewWebSocketUrl(baseUrl: string): string {
    const wsBase = baseUrl.replace(/^http/i, "ws");
    return `${wsBase}/camera/ws/preview`;
  },

  getProcessingConfig(baseUrl: string): Promise<ProcessingState> {
    return fetchJson<ProcessingState>(`${baseUrl}/processing/config`);
  },

  updateProcessingConfig(
    baseUrl: string,
    payload: ProcessingConfigUpdate
  ): Promise<ProcessingState> {
    return fetchJson<ProcessingState>(`${baseUrl}/processing/config`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  setCustomColor(
    baseUrl: string,
    r: number,
    g: number,
    b: number
  ): Promise<ProcessingState> {
    return fetchJson<ProcessingState>(`${baseUrl}/processing/custom-color`, {
      method: "POST",
      body: JSON.stringify({ r, g, b }),
    });
  },

  sampleColor(
    baseUrl: string,
    x: number,
    y: number
  ): Promise<{ sampled_hex: string; sampled_bgr: number[]; state: ProcessingState }> {
    return fetchJson(`${baseUrl}/processing/sample`, {
      method: "POST",
      body: JSON.stringify({ x, y }),
    });
  },

  captureBackground(baseUrl: string): Promise<ProcessingState> {
    return fetchJson<ProcessingState>(`${baseUrl}/processing/background/capture`, {
      method: "POST",
    });
  },

  clearBackground(baseUrl: string): Promise<ProcessingState> {
    return fetchJson<ProcessingState>(`${baseUrl}/processing/background/clear`, {
      method: "POST",
    });
  },

  startEffect(baseUrl: string): Promise<ProcessingState> {
    return fetchJson<ProcessingState>(`${baseUrl}/processing/effect/start`, {
      method: "POST",
    });
  },

  stopEffect(baseUrl: string): Promise<ProcessingState> {
    return fetchJson<ProcessingState>(`${baseUrl}/processing/effect/stop`, {
      method: "POST",
    });
  },

  getBackgroundPreviewUrl(baseUrl: string, version: number): string {
    return `${baseUrl}/processing/background/preview?v=${version}`;
  },

  startLiveRecording(baseUrl: string): Promise<LiveRecordingStatus> {
    return fetchJson<LiveRecordingStatus>(`${baseUrl}/processing/record/start`, {
      method: "POST",
    });
  },

  stopLiveRecording(baseUrl: string): Promise<LiveRecordingStatus> {
    return fetchJson<LiveRecordingStatus>(`${baseUrl}/processing/record/stop`, {
      method: "POST",
    });
  },

  exportLiveRecording(
    baseUrl: string,
    outputPath: string
  ): Promise<{ output_path: string; file_size_bytes: number }> {
    return fetchJson(`${baseUrl}/processing/record/export`, {
      method: "POST",
      body: JSON.stringify({ output_path: outputPath }),
    });
  },

  async discardLiveRecording(baseUrl: string): Promise<LiveRecordingStatus> {
    return fetchJson<LiveRecordingStatus>(`${baseUrl}/processing/record`, {
      method: "DELETE",
    });
  },

  getLiveRecordingPreviewUrl(baseUrl: string, nonce: number): string {
    return `${baseUrl}/processing/record/preview?v=${nonce}`;
  },

  getPhotoState(baseUrl: string): Promise<PhotoState> {
    return fetchJson<PhotoState>(`${baseUrl}/photo/state`);
  },

  importPhotoForeground(baseUrl: string, filePath: string): Promise<PhotoState> {
    return fetchJson<PhotoState>(`${baseUrl}/photo/import/foreground`, {
      method: "POST",
      body: JSON.stringify({ file_path: filePath }),
    });
  },

  importPhotoBackground(baseUrl: string, filePath: string): Promise<PhotoState> {
    return fetchJson<PhotoState>(`${baseUrl}/photo/import/background`, {
      method: "POST",
      body: JSON.stringify({ file_path: filePath }),
    });
  },

  updatePhotoConfig(
    baseUrl: string,
    payload: ProcessingConfigUpdate
  ): Promise<PhotoState> {
    return fetchJson<PhotoState>(`${baseUrl}/photo/config`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  setPhotoCustomColor(
    baseUrl: string,
    r: number,
    g: number,
    b: number
  ): Promise<PhotoState> {
    return fetchJson<PhotoState>(`${baseUrl}/photo/custom-color`, {
      method: "POST",
      body: JSON.stringify({ r, g, b }),
    });
  },

  processPhoto(baseUrl: string): Promise<PhotoState> {
    return fetchJson<PhotoState>(`${baseUrl}/photo/process`, {
      method: "POST",
    });
  },

  exportPhoto(
    baseUrl: string,
    outputPath: string,
    format: "png" | "jpeg",
    quality = 95
  ): Promise<PhotoExportResult> {
    return fetchJson<PhotoExportResult>(`${baseUrl}/photo/export`, {
      method: "POST",
      body: JSON.stringify({ output_path: outputPath, format, quality }),
    });
  },

  getPhotoSourcePreviewUrl(
    baseUrl: string,
    target: "foreground" | "background",
    version: number
  ): string {
    return `${baseUrl}/photo/preview/source/${target}?v=${version}`;
  },

  getPhotoResultPreviewUrl(
    baseUrl: string,
    mode: PreviewMode,
    version: number
  ): string {
    return `${baseUrl}/photo/preview/result?mode=${mode}&v=${version}`;
  },

  usePhotoCapture(
    baseUrl: string,
    target: "foreground" | "background",
    snapshotId: string
  ): Promise<PhotoState> {
    return fetchJson<PhotoState>(`${baseUrl}/photo/use-capture/${target}`, {
      method: "POST",
      body: JSON.stringify({ snapshot_id: snapshotId }),
    });
  },

  // Shared webcam capture & recording
  getCaptureStatus(baseUrl: string): Promise<{
    camera: CameraStatus;
    recording: RecordingStatus;
  }> {
    return fetchJson(`${baseUrl}/capture/status`);
  },

  claimCamera(
    baseUrl: string,
    payload: {
      owner: "live" | "photo" | "video";
      device_index?: number;
      width?: number;
      height?: number;
      fps?: number;
      force?: boolean;
    }
  ): Promise<CameraStatus> {
    return fetchJson<CameraStatus>(`${baseUrl}/capture/claim`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  releaseCamera(
    baseUrl: string,
    owner: "live" | "photo" | "video"
  ): Promise<CameraStatus> {
    return fetchJson<CameraStatus>(`${baseUrl}/capture/release`, {
      method: "POST",
      body: JSON.stringify({ owner }),
    });
  },

  captureStill(baseUrl: string): Promise<StillCaptureResult> {
    return fetchJson<StillCaptureResult>(`${baseUrl}/capture/still`, {
      method: "POST",
    });
  },

  getStillPreviewUrl(baseUrl: string, snapshotId: string): string {
    return `${baseUrl}/capture/still/${snapshotId}/preview`;
  },

  async discardStill(baseUrl: string, snapshotId: string): Promise<void> {
    await fetch(`${baseUrl}/capture/still/${snapshotId}`, { method: "DELETE" });
  },

  startRecording(baseUrl: string): Promise<RecordingStatus> {
    return fetchJson<RecordingStatus>(`${baseUrl}/capture/record/start`, {
      method: "POST",
    });
  },

  stopRecording(baseUrl: string): Promise<RecordingStatus> {
    return fetchJson<RecordingStatus>(`${baseUrl}/capture/record/stop`, {
      method: "POST",
    });
  },

  async discardRecording(baseUrl: string): Promise<void> {
    await fetch(`${baseUrl}/capture/record`, { method: "DELETE" });
  },

  getRecordingPreviewUrl(baseUrl: string, nonce: number): string {
    return `${baseUrl}/capture/record/preview?t=${nonce}`;
  },

  // Video Studio
  getVideoState(baseUrl: string): Promise<VideoState> {
    return fetchJson<VideoState>(`${baseUrl}/video/state`);
  },

  importVideoFile(baseUrl: string, filePath: string): Promise<VideoState> {
    return fetchJson<VideoState>(`${baseUrl}/video/import/video`, {
      method: "POST",
      body: JSON.stringify({ file_path: filePath }),
    });
  },

  useRecordedVideo(baseUrl: string): Promise<VideoState> {
    return fetchJson<VideoState>(`${baseUrl}/video/use-recording`, {
      method: "POST",
    });
  },

  importVideoBackground(baseUrl: string, filePath: string): Promise<VideoState> {
    return fetchJson<VideoState>(`${baseUrl}/video/import/background`, {
      method: "POST",
      body: JSON.stringify({ file_path: filePath }),
    });
  },

  useVideoBackgroundCapture(
    baseUrl: string,
    snapshotId: string
  ): Promise<VideoState> {
    return fetchJson<VideoState>(`${baseUrl}/video/use-capture/background`, {
      method: "POST",
      body: JSON.stringify({ snapshot_id: snapshotId }),
    });
  },

  getVideoBackgroundPreviewUrl(baseUrl: string, version: number): string {
    return `${baseUrl}/video/preview/background?v=${version}`;
  },

  updateVideoConfig(
    baseUrl: string,
    payload: ProcessingConfigUpdate
  ): Promise<VideoState> {
    return fetchJson<VideoState>(`${baseUrl}/video/config`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  setVideoCustomColor(
    baseUrl: string,
    r: number,
    g: number,
    b: number
  ): Promise<VideoState> {
    return fetchJson<VideoState>(`${baseUrl}/video/custom-color`, {
      method: "POST",
      body: JSON.stringify({ r, g, b }),
    });
  },

  getVideoFramePreviewUrl(
    baseUrl: string,
    frameIndex: number,
    mode: PreviewMode,
    version: number
  ): string {
    return `${baseUrl}/video/preview/frame?index=${frameIndex}&mode=${mode}&v=${version}`;
  },

  startVideoExport(
    baseUrl: string,
    outputPath: string
  ): Promise<VideoExportStatus> {
    return fetchJson<VideoExportStatus>(`${baseUrl}/video/export`, {
      method: "POST",
      body: JSON.stringify({ output_path: outputPath }),
    });
  },

  cancelVideoExport(baseUrl: string): Promise<VideoExportStatus> {
    return fetchJson<VideoExportStatus>(`${baseUrl}/video/export/cancel`, {
      method: "POST",
    });
  },

  // Assisted Detection & Colour Profiles
  freezeStudioFrame(
    baseUrl: string,
    studio: StudioTarget,
    frameIndex?: number
  ): Promise<{ studio: StudioTarget; width: number; height: number }> {
    return fetchJson(`${baseUrl}/profiles/freeze`, {
      method: "POST",
      body: JSON.stringify({
        studio,
        frame_index: frameIndex ?? null,
      }),
    });
  },

  getFrozenFrameUrl(
    baseUrl: string,
    studio: StudioTarget,
    nonce: number
  ): string {
    return `${baseUrl}/profiles/frozen/${studio}?v=${nonce}`;
  },

  async clearFrozenFrame(baseUrl: string, studio: StudioTarget): Promise<void> {
    await fetch(`${baseUrl}/profiles/frozen/${studio}`, { method: "DELETE" });
  },

  estimateProfile(
    baseUrl: string,
    studio: StudioTarget,
    regions: SampleRegion[]
  ): Promise<EstimatedProfile> {
    return fetchJson<EstimatedProfile>(`${baseUrl}/profiles/estimate`, {
      method: "POST",
      body: JSON.stringify({ studio, regions }),
    });
  },

  async previewProfileMask(
    baseUrl: string,
    payload: {
      studio: StudioTarget;
      ranges: HSVRange[];
      sensitivity: number;
      noise_removal: number;
      kernel_size: number;
      edge_feather: number;
      mode: "mask" | "overlay";
    }
  ): Promise<Blob> {
    const response = await fetch(`${baseUrl}/profiles/preview-mask`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} generating mask preview`);
    }
    return await response.blob();
  },

  applyProfileToStudio(
    baseUrl: string,
    payload: {
      studio: StudioTarget;
      ranges: HSVRange[];
      sensitivity: number;
      noise_removal?: number;
      kernel_size?: number;
      edge_feather?: number;
      min_component_area?: number;
      min_area_ratio_percent?: number;
      spatial_filtering_enabled?: boolean;
      lighting_baseline?: Record<string, unknown> | null;
    }
  ): Promise<unknown> {
    return fetchJson(`${baseUrl}/profiles/apply`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  listSavedProfiles(
    baseUrl: string
  ): Promise<{ profiles: SavedColorProfile[] }> {
    return fetchJson(`${baseUrl}/profiles`);
  },

  saveProfile(
    baseUrl: string,
    payload: {
      name: string;
      ranges: HSVRange[];
      sensitivity: number;
      noise_removal: number;
      kernel_size: number;
      edge_feather: number;
      min_component_area?: number;
      min_area_ratio_percent?: number;
      spatial_filtering_enabled?: boolean;
      lighting_baseline?: Record<string, unknown> | null;
      overwrite?: boolean;
    }
  ): Promise<SavedColorProfile> {
    return fetchJson<SavedColorProfile>(`${baseUrl}/profiles`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  renameProfile(
    baseUrl: string,
    profileId: string,
    name: string
  ): Promise<SavedColorProfile> {
    return fetchJson<SavedColorProfile>(`${baseUrl}/profiles/${profileId}`, {
      method: "PATCH",
      body: JSON.stringify({ name }),
    });
  },

  deleteProfile(
    baseUrl: string,
    profileId: string
  ): Promise<{ deleted: boolean; id: string }> {
    return fetchJson(`${baseUrl}/profiles/${profileId}`, {
      method: "DELETE",
    });
  },

  // Persistent Application Settings
  getSettings(baseUrl: string): Promise<AppSettings> {
    return fetchJson<AppSettings>(`${baseUrl}/settings`);
  },

  updateSettings(
    baseUrl: string,
    patch: Partial<{
      general: Partial<AppSettings["general"]>;
      detection: Partial<AppSettings["detection"]>;
      camera: Partial<AppSettings["camera"]>;
      processing: Partial<AppSettings["processing"]>;
      appearance: Partial<AppSettings["appearance"]>;
    }>
  ): Promise<AppSettings> {
    return fetchJson<AppSettings>(`${baseUrl}/settings`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  resetSettings(baseUrl: string): Promise<AppSettings> {
    return fetchJson<AppSettings>(`${baseUrl}/settings/reset`, {
      method: "POST",
    });
  },
};
