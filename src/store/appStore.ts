import { create } from "zustand";
import {
  backendClient,
  type AppSettings,
  type BackendHealth,
  type CalibrationStatus,
  type CameraDevice,
  type CameraStatus,
  type InterferenceAnalysis,
  type LightingStatus,
  type LiveRecordingStatus,
  type PreviewMode,
  type ProcessingConfigUpdate,
  type ProcessingState,
  type ProcessingStatus,
  type SavedColorProfile,
} from "../services/backendClient";
import type {
  AppInfo,
  BackendStatusInfo,
  LogEntry,
} from "../types/electron";

export type StudioPage = "home" | "live" | "photo" | "video" | "settings";

interface AppState {
  activePage: StudioPage;
  appInfo: AppInfo | null;
  backendStatus: BackendStatusInfo;
  backendHealth: BackendHealth | null;
  cameraDevices: CameraDevice[];
  cameraStatus: CameraStatus | null;
  selectedDeviceIndex: number;
  requestedWidth: number;
  requestedHeight: number;
  requestedFps: number;
  isProbingCameras: boolean;
  isStartingCamera: boolean;
  isCapturingBackground: boolean;
  calibrationActionError: string | null;
  backgroundPreviewVersion: number;
  processingState: ProcessingState | null;
  savedProfiles: SavedColorProfile[];
  appSettings: AppSettings | null;
  startupApplied: boolean;
  customHexColor: string;
  logs: LogEntry[];

  setActivePage: (page: StudioPage) => void;
  fetchSavedProfiles: () => Promise<void>;
  fetchAppSettings: () => Promise<void>;
  updateAppSettings: (
    patch: Partial<{
      general: Partial<AppSettings["general"]>;
      detection: Partial<AppSettings["detection"]>;
      camera: Partial<AppSettings["camera"]>;
      processing: Partial<AppSettings["processing"]>;
      appearance: Partial<AppSettings["appearance"]>;
    }>
  ) => Promise<void>;
  resetAppSettings: () => Promise<void>;
  setSelectedDeviceIndex: (index: number) => void;
  selectCameraDevice: (index: number) => Promise<void>;
  setResolution: (width: number, height: number) => Promise<void>;
  setRequestedFps: (fps: number) => Promise<void>;
  setCameraStatus: (status: CameraStatus | null) => void;
  syncStreamStatus: (patch: {
    processing?: ProcessingStatus;
    interference?: InterferenceAnalysis;
    lighting?: LightingStatus;
    calibration?: CalibrationStatus;
    effect_active?: boolean;
    preview_mode?: PreviewMode;
    recording?: LiveRecordingStatus;
  }) => void;
  fetchProcessingConfig: () => Promise<void>;
  updateProcessingConfig: (patch: ProcessingConfigUpdate) => Promise<void>;
  applyCustomHexColor: (hex: string) => Promise<void>;
  sampleColorAt: (x: number, y: number) => Promise<void>;
  captureBackground: () => Promise<boolean>;
  clearBackground: () => Promise<void>;
  startEffect: () => Promise<void>;
  stopEffect: () => Promise<void>;
  initDesktopBridge: () => () => void;
  refreshHealth: () => Promise<void>;
  probeCameras: () => Promise<void>;
  startCamera: () => Promise<void>;
  stopCamera: () => Promise<void>;
  startBackend: () => Promise<void>;
  stopBackend: () => Promise<void>;
  restartBackend: () => Promise<void>;
}

const DEFAULT_BACKEND_STATUS: BackendStatusInfo = {
  state: "stopped",
  pid: null,
  port: 8765,
  baseUrl: "http://127.0.0.1:8765",
  error: null,
  lastCheckedAt: new Date().toISOString(),
};

function makeErrorStatus(
  error: string,
  width = 1280,
  height = 720,
  fps = 30
): CameraStatus {
  return {
    available: false,
    running: false,
    device_index: null,
    owner: null,
    width: 0,
    height: 0,
    requested_width: width,
    requested_height: height,
    requested_fps: fps,
    reported_fps: 0,
    capture_fps: 0,
    fps: 0,
    fallback_notice: null,
    error,
  };
}

export const useAppStore = create<AppState>((set, get) => ({
  activePage: "home",
  appInfo: null,
  backendStatus: DEFAULT_BACKEND_STATUS,
  backendHealth: null,
  cameraDevices: [],
  cameraStatus: null,
  selectedDeviceIndex: 0,
  requestedWidth: 1280,
  requestedHeight: 720,
  requestedFps: 30,
  isProbingCameras: false,
  isStartingCamera: false,
  isCapturingBackground: false,
  calibrationActionError: null,
  backgroundPreviewVersion: 0,
  processingState: null,
  savedProfiles: [],
  appSettings: null,
  startupApplied: false,
  customHexColor: "#22c55e",
  logs: [],

  setActivePage: (page) => set({ activePage: page }),
  fetchSavedProfiles: async () => {
    const { backendStatus } = get();
    if (backendStatus.state !== "running") return;
    try {
      const res = await backendClient.listSavedProfiles(backendStatus.baseUrl);
      set({ savedProfiles: res.profiles });
    } catch {
      // Ignore transient errors.
    }
  },
  fetchAppSettings: async () => {
    const { backendStatus, startupApplied, cameraStatus } = get();
    if (backendStatus.state !== "running") return;
    try {
      const settings = await backendClient.getSettings(backendStatus.baseUrl);
      set({ appSettings: settings });
      if (!startupApplied) {
        set({
          startupApplied: true,
          activePage: settings.general.startup_workspace,
          ...(cameraStatus?.running
            ? {}
            : {
                selectedDeviceIndex: settings.camera.preferred_device_index,
                requestedWidth: settings.camera.preferred_width,
                requestedHeight: settings.camera.preferred_height,
                requestedFps: settings.camera.preferred_fps,
              }),
        });
      }
    } catch {
      // Ignore transient errors.
    }
  },
  updateAppSettings: async (patch) => {
    const { backendStatus } = get();
    if (backendStatus.state !== "running") return;
    const updated = await backendClient.updateSettings(
      backendStatus.baseUrl,
      patch
    );
    set({ appSettings: updated });
  },
  resetAppSettings: async () => {
    const { backendStatus } = get();
    if (backendStatus.state !== "running") return;
    const reset = await backendClient.resetSettings(backendStatus.baseUrl);
    set({ appSettings: reset });
  },
  setSelectedDeviceIndex: (index) => set({ selectedDeviceIndex: index }),
  setCameraStatus: (status) => set({ cameraStatus: status }),
  syncStreamStatus: (patch) =>
    set((state) => {
      if (!state.processingState) return state;
      return {
        processingState: {
          ...state.processingState,
          status: patch.processing ?? state.processingState.status,
          interference:
            patch.interference ?? state.processingState.interference,
          lighting: patch.lighting ?? state.processingState.lighting,
          calibration: patch.calibration ?? state.processingState.calibration,
          effect_active:
            patch.effect_active ?? state.processingState.effect_active,
          preview_mode:
            patch.preview_mode ?? state.processingState.preview_mode,
          recording: patch.recording ?? state.processingState.recording,
        },
      };
    }),

  fetchProcessingConfig: async () => {
    const { backendStatus } = get();
    if (backendStatus.state !== "running") return;
    try {
      const proc = await backendClient.getProcessingConfig(backendStatus.baseUrl);
      set({ processingState: proc });
    } catch {
      // Ignore transient errors while backend starts.
    }
  },

  updateProcessingConfig: async (patch) => {
    const { backendStatus } = get();
    if (backendStatus.state !== "running") return;
    try {
      const next = await backendClient.updateProcessingConfig(
        backendStatus.baseUrl,
        patch
      );
      set({ processingState: next });
    } catch {
      // Ignore transient errors.
    }
  },

  applyCustomHexColor: async (hex) => {
    set({ customHexColor: hex });
    const { backendStatus } = get();
    if (backendStatus.state !== "running") return;
    const clean = hex.replace("#", "");
    if (clean.length !== 6) return;
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return;
    try {
      const next = await backendClient.setCustomColor(
        backendStatus.baseUrl,
        r,
        g,
        b
      );
      set({ processingState: next });
    } catch {
      // Ignore transient errors.
    }
  },

  sampleColorAt: async (x, y) => {
    const { backendStatus } = get();
    if (backendStatus.state !== "running") return;
    try {
      const result = await backendClient.sampleColor(backendStatus.baseUrl, x, y);
      set({
        processingState: result.state,
        customHexColor: result.sampled_hex,
      });
    } catch {
      // Ignore if no frame is available.
    }
  },

  captureBackground: async () => {
    const { backendStatus } = get();
    if (backendStatus.state !== "running") return false;
    set({ isCapturingBackground: true, calibrationActionError: null });
    try {
      const next = await backendClient.captureBackground(backendStatus.baseUrl);
      set((state) => ({
        processingState: next,
        backgroundPreviewVersion: state.backgroundPreviewVersion + 1,
        calibrationActionError: null,
      }));
      return true;
    } catch (err) {
      set({
        calibrationActionError:
          err instanceof Error ? err.message : "Background capture failed.",
      });
      await get().fetchProcessingConfig();
      return false;
    } finally {
      set({ isCapturingBackground: false });
    }
  },

  clearBackground: async () => {
    const { backendStatus } = get();
    if (backendStatus.state !== "running") return;
    try {
      const next = await backendClient.clearBackground(backendStatus.baseUrl);
      set({ processingState: next, calibrationActionError: null });
    } catch {
      // Ignore transient errors.
    }
  },

  startEffect: async () => {
    const { backendStatus } = get();
    if (backendStatus.state !== "running") return;
    set({ calibrationActionError: null });
    try {
      const next = await backendClient.startEffect(backendStatus.baseUrl);
      set({ processingState: next });
    } catch (err) {
      set({
        calibrationActionError:
          err instanceof Error ? err.message : "Unable to start invisibility effect.",
      });
    }
  },

  stopEffect: async () => {
    const { backendStatus } = get();
    if (backendStatus.state !== "running") return;
    try {
      const next = await backendClient.stopEffect(backendStatus.baseUrl);
      set({ processingState: next });
    } catch {
      // Ignore transient errors.
    }
  },

  selectCameraDevice: async (index) => {
    const prev = get().selectedDeviceIndex;
    set({ selectedDeviceIndex: index });
    const { cameraStatus, backendStatus } = get();
    if (
      cameraStatus?.running &&
      prev !== index &&
      backendStatus.state === "running"
    ) {
      await get().startCamera();
    }
  },

  setResolution: async (width, height) => {
    const { requestedWidth, requestedHeight, cameraStatus, backendStatus } =
      get();
    if (requestedWidth === width && requestedHeight === height) return;
    set({ requestedWidth: width, requestedHeight: height });
    if (cameraStatus?.running && backendStatus.state === "running") {
      await get().startCamera();
    }
  },

  setRequestedFps: async (fps) => {
    const { requestedFps, cameraStatus, backendStatus } = get();
    if (requestedFps === fps) return;
    set({ requestedFps: fps });
    if (cameraStatus?.running && backendStatus.state === "running") {
      await get().startCamera();
    }
  },

  initDesktopBridge: () => {
    const api = window.electronAPI;
    if (!api) {
      return () => {};
    }

    void api.getAppInfo().then((appInfo) => set({ appInfo }));
    void api.getBackendLogs().then((logs) => set({ logs }));
    void api.getBackendStatus().then((status) => {
      set({ backendStatus: status });
      if (status.state === "running") {
        void get().refreshHealth();
        void get().probeCameras();
        void get().fetchProcessingConfig();
        void get().fetchSavedProfiles();
        void get().fetchAppSettings();
      }
    });

    const unsubStatus = api.onBackendStatus((status) => {
      set({ backendStatus: status });
      if (status.state === "running") {
        void get().refreshHealth();
        void get().probeCameras();
        void get().fetchProcessingConfig();
        void get().fetchSavedProfiles();
        void get().fetchAppSettings();
      } else if (status.state === "stopped" || status.state === "error") {
        set({ backendHealth: null, cameraStatus: null, processingState: null });
      }
    });

    const unsubLog = api.onBackendLog((entry) => {
      set((state) => ({
        logs: [...state.logs.slice(-199), entry],
      }));
    });

    return () => {
      unsubStatus();
      unsubLog();
    };
  },

  refreshHealth: async () => {
    const { backendStatus } = get();
    if (backendStatus.state !== "running") return;
    try {
      const health = await backendClient.getHealth(backendStatus.baseUrl);
      set({ backendHealth: health });
    } catch {
      set({ backendHealth: null });
    }
  },

  probeCameras: async () => {
    const { backendStatus, requestedWidth, requestedHeight, requestedFps } =
      get();
    if (backendStatus.state !== "running") return;
    set({ isProbingCameras: true });
    try {
      const result = await backendClient.listCameraDevices(
        backendStatus.baseUrl
      );
      set((state) => ({
        cameraDevices: result.devices,
        cameraStatus: result.status,
        selectedDeviceIndex:
          result.devices.length > 0 &&
          !result.devices.some((d) => d.index === state.selectedDeviceIndex)
            ? result.devices[0].index
            : state.selectedDeviceIndex,
      }));
    } catch (err) {
      set({
        cameraDevices: [],
        cameraStatus: makeErrorStatus(
          err instanceof Error
            ? err.message
            : "Failed to query camera devices from backend.",
          requestedWidth,
          requestedHeight,
          requestedFps
        ),
      });
    } finally {
      set({ isProbingCameras: false });
    }
  },

  startCamera: async () => {
    const {
      backendStatus,
      selectedDeviceIndex,
      requestedWidth,
      requestedHeight,
      requestedFps,
    } = get();
    if (backendStatus.state !== "running") return;
    set({ isStartingCamera: true });
    try {
      const status = await backendClient.startCamera(backendStatus.baseUrl, {
        device_index: selectedDeviceIndex,
        width: requestedWidth,
        height: requestedHeight,
        fps: requestedFps,
      });
      set({ cameraStatus: status });
    } catch (err) {
      set({
        cameraStatus: makeErrorStatus(
          err instanceof Error ? err.message : "Failed to start camera.",
          requestedWidth,
          requestedHeight,
          requestedFps
        ),
      });
    } finally {
      set({ isStartingCamera: false });
    }
  },

  stopCamera: async () => {
    const { backendStatus } = get();
    if (backendStatus.state !== "running") return;
    try {
      const status = await backendClient.stopCamera(backendStatus.baseUrl);
      set({ cameraStatus: status });
    } catch {
      // Ignore stop errors if backend is already stopping.
    }
  },

  startBackend: async () => {
    const api = window.electronAPI;
    if (!api) return;
    const status = await api.startBackend();
    set({ backendStatus: status });
  },

  stopBackend: async () => {
    const api = window.electronAPI;
    if (!api) return;
    const status = await api.stopBackend();
    set({ backendStatus: status, backendHealth: null, cameraStatus: null });
  },

  restartBackend: async () => {
    const api = window.electronAPI;
    if (!api) return;
    const status = await api.restartBackend();
    set({ backendStatus: status });
  },
}));
