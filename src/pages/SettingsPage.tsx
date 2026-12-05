import { useState } from "react";
import {
  Bookmark,
  Camera,
  Check,
  CheckCircle2,
  Cpu,
  Edit2,
  FolderOpen,
  Info,
  Palette,
  Play,
  RefreshCw,
  RotateCcw,
  Settings as SettingsIcon,
  Sliders,
  Square,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { BackendStatusBadge } from "../components/BackendStatusBadge";
import {
  backendClient,
  type ColorPreset,
  type HSVRange,
  type SavedColorProfile,
  type StudioTarget,
} from "../services/backendClient";
import { useAppStore } from "../store/appStore";

type SettingsSection =
  | "general"
  | "detection"
  | "camera"
  | "processing"
  | "profiles"
  | "appearance"
  | "about";

const SECTIONS: Array<{
  id: SettingsSection;
  label: string;
  icon: typeof SettingsIcon;
}> = [
  { id: "general", label: "General", icon: SettingsIcon },
  { id: "detection", label: "Detection", icon: Sliders },
  { id: "camera", label: "Camera", icon: Camera },
  { id: "processing", label: "Processing", icon: Cpu },
  { id: "profiles", label: "Colour Profiles", icon: Bookmark },
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "about", label: "About", icon: Info },
];

const COLOR_PRESETS: Array<{ id: ColorPreset; label: string }> = [
  { id: "red", label: "Red (Wrap-Around)" },
  { id: "green", label: "Green" },
  { id: "blue", label: "Blue" },
  { id: "yellow", label: "Yellow" },
  { id: "magenta", label: "Magenta" },
  { id: "cyan", label: "Cyan" },
  { id: "custom", label: "Custom" },
];

const RESOLUTIONS = [
  { label: "640 x 480 (SD)", width: 640, height: 480 },
  { label: "1280 x 720 (HD)", width: 1280, height: 720 },
  { label: "1920 x 1080 (Full HD)", width: 1920, height: 1080 },
];

const FPS_LIST = [15, 24, 30, 60];
const KERNEL_LIST = [3, 5, 7, 9, 11];

function ScopeBadge({ label }: { label: string }) {
  return (
    <span className="rounded border border-surface-700 bg-surface-950 px-2 py-0.5 text-[11px] text-zinc-400">
      {label}
    </span>
  );
}

export function SettingsPage() {
  const backendStatus = useAppStore((s) => s.backendStatus);
  const backendHealth = useAppStore((s) => s.backendHealth);
  const appInfo = useAppStore((s) => s.appInfo);
  const logs = useAppStore((s) => s.logs);
  const cameraDevices = useAppStore((s) => s.cameraDevices);
  const cameraStatus = useAppStore((s) => s.cameraStatus);
  const isProbingCameras = useAppStore((s) => s.isProbingCameras);
  const savedProfiles = useAppStore((s) => s.savedProfiles);
  const appSettings = useAppStore((s) => s.appSettings);

  const startBackend = useAppStore((s) => s.startBackend);
  const stopBackend = useAppStore((s) => s.stopBackend);
  const restartBackend = useAppStore((s) => s.restartBackend);
  const refreshHealth = useAppStore((s) => s.refreshHealth);
  const probeCameras = useAppStore((s) => s.probeCameras);
  const fetchSavedProfiles = useAppStore((s) => s.fetchSavedProfiles);
  const updateAppSettings = useAppStore((s) => s.updateAppSettings);
  const resetAppSettings = useAppStore((s) => s.resetAppSettings);

  const [activeSection, setActiveSection] =
    useState<SettingsSection>("general");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const [applyTarget, setApplyTarget] = useState<StudioTarget>("live");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const isRunning = backendStatus.state === "running";
  const isBusy =
    backendStatus.state === "starting" || backendStatus.state === "stopping";
  const confirmDestructive =
    appSettings?.general.confirm_destructive_actions ?? true;

  const handlePatch = async (
    patch: Parameters<typeof updateAppSettings>[0],
    message?: string
  ) => {
    setError(null);
    setNotice(null);
    try {
      await updateAppSettings(patch);
      if (message) setNotice(message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save settings.");
    }
  };

  const handleBrowseExportDir = async () => {
    if (!window.electronAPI) return;
    const res = await window.electronAPI.openDirectoryDialog();
    if (!res.canceled && res.dirPath) {
      await handlePatch(
        { general: { default_export_dir: res.dirPath } },
        "Updated default export folder."
      );
    }
  };

  const handleReset = async () => {
    setError(null);
    setNotice(null);
    try {
      await resetAppSettings();
      setConfirmReset(false);
      setNotice("Restored default settings. Saved colour profiles were kept.");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to reset settings."
      );
    }
  };

  const handleDefaultRangeChange = (
    idx: number,
    field: keyof HSVRange,
    value: number
  ) => {
    if (!appSettings) return;
    const updated = appSettings.detection.default_ranges.map((r, i) => {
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
    });
    void handlePatch({ detection: { default_ranges: updated } });
  };

  const handleApplyDefaultsToLive = async () => {
    if (!isRunning || !appSettings) return;
    setError(null);
    try {
      await backendClient.updateProcessingConfig(backendStatus.baseUrl, {
        preset: appSettings.detection.default_preset,
        ranges: appSettings.detection.default_ranges,
        sensitivity: appSettings.detection.default_sensitivity,
        noise_removal: appSettings.detection.default_noise_removal,
        kernel_size: appSettings.detection.default_kernel_size,
        edge_feather: appSettings.detection.default_edge_feather,
      });
      setNotice("Applied default detection settings to Live Studio.");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to apply settings to Live Studio."
      );
    }
  };

  const handleApplyProfile = async (profile: SavedColorProfile) => {
    if (!isRunning) return;
    setError(null);
    try {
      await backendClient.applyProfileToStudio(backendStatus.baseUrl, {
        studio: applyTarget,
        ranges: profile.ranges,
        sensitivity: profile.sensitivity,
        noise_removal: profile.noise_removal,
        kernel_size: profile.kernel_size,
        edge_feather: profile.edge_feather,
        min_component_area: profile.min_component_area,
        min_area_ratio_percent: profile.min_area_ratio_percent,
        spatial_filtering_enabled: profile.spatial_filtering_enabled,
        lighting_baseline: profile.lighting_baseline ?? null,
      });
      setNotice(
        `Applied profile "${profile.name}" to ${applyTarget.toUpperCase()} Studio.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to apply profile.");
    }
  };

  const handleRenameProfile = async (profileId: string) => {
    const clean = renameValue.trim();
    if (!clean || !isRunning) return;
    setError(null);
    try {
      await backendClient.renameProfile(
        backendStatus.baseUrl,
        profileId,
        clean
      );
      setRenamingId(null);
      await fetchSavedProfiles();
      setNotice(`Renamed profile to "${clean}".`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to rename profile."
      );
    }
  };

  const handleDeleteProfile = async (profileId: string) => {
    if (!isRunning) return;
    setError(null);
    try {
      await backendClient.deleteProfile(backendStatus.baseUrl, profileId);
      setDeletingId(null);
      await fetchSavedProfiles();
      setNotice("Deleted saved colour profile.");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to delete profile."
      );
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-surface-700/80 bg-surface-950 px-6 py-4">
        <div>
          <h1 className="text-xl font-semibold text-zinc-100">Settings</h1>
          <p className="text-xs text-zinc-400">
            Configure application preferences, detection defaults, camera
            preferences, and saved colour profiles.
          </p>
        </div>
        <BackendStatusBadge
          state={backendStatus.state}
          port={backendStatus.port}
        />
      </header>

      <div className="grid min-h-0 flex-1 md:grid-cols-[220px_1fr]">
        <nav className="flex flex-row gap-1 overflow-x-auto border-b border-surface-700/80 bg-surface-900/60 p-3 md:flex-col md:border-r md:border-b-0">
          {SECTIONS.map((sec) => {
            const Icon = sec.icon;
            const active = activeSection === sec.id;
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => setActiveSection(sec.id)}
                className={`flex shrink-0 items-center gap-2.5 rounded-md px-3 py-2 text-left text-xs font-medium transition-colors ${
                  active
                    ? "bg-surface-800 text-zinc-100 ring-1 ring-surface-600"
                    : "text-zinc-400 hover:bg-surface-850 hover:text-zinc-200"
                }`}
              >
                <Icon
                  className={`h-4 w-4 ${
                    active ? "text-accent-500" : "text-zinc-500"
                  }`}
                />
                <span>{sec.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="min-h-0 overflow-y-auto p-6">
          <div className="mx-auto max-w-3xl space-y-5">
            {notice && (
              <div className="flex items-center gap-2 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                <span>{notice}</span>
              </div>
            )}

            {error && (
              <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
                {error}
              </div>
            )}

            {activeSection === "general" && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-base font-semibold text-zinc-100">
                      General
                    </h2>
                    <p className="text-xs text-zinc-400">
                      Startup behaviour, export folder, and confirmation
                      preferences.
                    </p>
                  </div>
                  <ScopeBadge label="Persists locally" />
                </div>

                <div className="space-y-4 rounded-lg border border-surface-700/80 bg-surface-900 p-5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="font-medium text-zinc-200">
                        Default Startup Workspace
                      </div>
                      <div className="text-zinc-400">
                        Workspace opened automatically when launching the app.{" "}
                        <span className="text-zinc-500">
                          (Applies on next launch)
                        </span>
                      </div>
                    </div>
                    <select
                      aria-label="Default startup workspace"
                      disabled={!isRunning || !appSettings}
                      value={appSettings?.general.startup_workspace ?? "home"}
                      onChange={(e) =>
                        void handlePatch({
                          general: {
                            startup_workspace: e.target.value as
                              | "home"
                              | "live"
                              | "photo"
                              | "video",
                          },
                        })
                      }
                      className="rounded border border-surface-700 bg-surface-950 px-3 py-1.5 text-zinc-200"
                    >
                      <option value="home">Home</option>
                      <option value="live">Live Studio</option>
                      <option value="photo">Photo Studio</option>
                      <option value="video">Video Studio</option>
                    </select>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-surface-800 pt-4">
                    <div>
                      <div className="font-medium text-zinc-200">
                        Confirm Destructive Actions
                      </div>
                      <div className="text-zinc-400">
                        Ask before deleting saved colour profiles or resetting
                        settings.{" "}
                        <span className="text-zinc-500">
                          (Applies immediately)
                        </span>
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      aria-label="Confirm destructive actions"
                      disabled={!isRunning || !appSettings}
                      checked={
                        appSettings?.general.confirm_destructive_actions ?? true
                      }
                      onChange={(e) =>
                        void handlePatch({
                          general: {
                            confirm_destructive_actions: e.target.checked,
                          },
                        })
                      }
                      className="h-4 w-4 accent-accent-500"
                    />
                  </div>

                  <div className="space-y-2 border-t border-surface-800 pt-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="font-medium text-zinc-200">
                          Default Export Directory
                        </div>
                        <div className="text-zinc-400">
                          Initial folder opened by Save As dialogs in Live,
                          Photo, and Video Studio.{" "}
                          <span className="text-zinc-500">
                            (Applies immediately)
                          </span>
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={
                          appSettings?.general.default_export_dir ??
                          "System default"
                        }
                        className="min-w-0 flex-1 rounded border border-surface-700 bg-surface-950 px-3 py-1.5 font-mono text-[11px] text-zinc-300"
                      />
                      <button
                        type="button"
                        disabled={!isRunning}
                        onClick={() => void handleBrowseExportDir()}
                        className="inline-flex items-center gap-1.5 rounded border border-surface-600 bg-surface-800 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-surface-700 disabled:opacity-40"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                        <span>Browse</span>
                      </button>
                      {appSettings?.general.default_export_dir && (
                        <button
                          type="button"
                          onClick={() =>
                            void handlePatch({
                              general: { default_export_dir: null },
                            })
                          }
                          className="rounded border border-surface-700 bg-surface-850 px-2.5 py-1.5 text-xs text-zinc-400 hover:text-zinc-200"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-surface-800 pt-4">
                    <div>
                      <div className="font-medium text-zinc-200">
                        Restore Default Settings
                      </div>
                      <div className="text-zinc-400">
                        Resets General, Detection, Camera, and Processing
                        preferences. Saved colour profiles are preserved.
                      </div>
                    </div>

                    {confirmReset ? (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmReset(false)}
                          className="rounded border border-surface-700 bg-surface-850 px-3 py-1.5 text-zinc-300"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleReset()}
                          className="rounded bg-rose-600 px-3 py-1.5 font-medium text-white hover:bg-rose-500"
                        >
                          Confirm Reset
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={!isRunning}
                        onClick={() => {
                          if (confirmDestructive) setConfirmReset(true);
                          else void handleReset();
                        }}
                        className="inline-flex items-center gap-1.5 rounded border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 font-medium text-rose-200 hover:bg-rose-500/20 disabled:opacity-40"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>Restore Defaults</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {activeSection === "detection" && appSettings && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold text-zinc-100">
                      Detection Defaults
                    </h2>
                    <p className="text-xs text-zinc-400">
                      Global HSV and mask-refinement defaults. Does not
                      overwrite active studio sessions unless applied explicitly.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!isRunning}
                    onClick={() => void handleApplyDefaultsToLive()}
                    className="rounded border border-surface-600 bg-surface-800 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-surface-700 disabled:opacity-40"
                  >
                    Apply to Live Studio
                  </button>
                </div>

                <div className="space-y-4 rounded-lg border border-surface-700/80 bg-surface-900 p-5 text-xs">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="font-medium text-zinc-200">
                        Default Cloak Colour Preset
                      </div>
                      <div className="text-zinc-400">
                        Red uses dual hue intervals to handle 0/179 wrap-around.
                      </div>
                    </div>
                    <select
                      value={appSettings.detection.default_preset}
                      onChange={(e) =>
                        void handlePatch({
                          detection: {
                            default_preset: e.target.value as ColorPreset,
                          },
                        })
                      }
                      className="rounded border border-surface-700 bg-surface-950 px-3 py-1.5 text-zinc-200"
                    >
                      {COLOR_PRESETS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid gap-4 border-t border-surface-800 pt-4 sm:grid-cols-2">
                    <div className="space-y-1">
                      <div className="flex justify-between">
                        <span className="text-zinc-300">
                          Detection Sensitivity
                        </span>
                        <span className="font-mono text-zinc-200">
                          {appSettings.detection.default_sensitivity}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={appSettings.detection.default_sensitivity}
                        onChange={(e) =>
                          void handlePatch({
                            detection: {
                              default_sensitivity: Number(e.target.value),
                            },
                          })
                        }
                        className="w-full accent-accent-500"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between">
                        <span className="text-zinc-300">Noise Removal</span>
                        <span className="font-mono text-zinc-200">
                          {appSettings.detection.default_noise_removal}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={5}
                        value={appSettings.detection.default_noise_removal}
                        onChange={(e) =>
                          void handlePatch({
                            detection: {
                              default_noise_removal: Number(e.target.value),
                            },
                          })
                        }
                        className="w-full accent-accent-500"
                      />
                    </div>

                    <div className="flex items-center justify-between">
                      <span className="text-zinc-300">
                        Morphological Kernel
                      </span>
                      <select
                        value={appSettings.detection.default_kernel_size}
                        onChange={(e) =>
                          void handlePatch({
                            detection: {
                              default_kernel_size: Number(e.target.value),
                            },
                          })
                        }
                        className="rounded border border-surface-700 bg-surface-950 px-2.5 py-1 text-zinc-200"
                      >
                        {KERNEL_LIST.map((k) => (
                          <option key={k} value={k}>
                            {k} x {k} px
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between">
                        <span className="text-zinc-300">Edge Feathering</span>
                        <span className="font-mono text-zinc-200">
                          {appSettings.detection.default_edge_feather}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={15}
                        value={appSettings.detection.default_edge_feather}
                        onChange={(e) =>
                          void handlePatch({
                            detection: {
                              default_edge_feather: Number(e.target.value),
                            },
                          })
                        }
                        className="w-full accent-accent-500"
                      />
                    </div>
                  </div>

                  <div className="space-y-3 border-t border-surface-800 pt-4">
                    <div className="font-medium text-zinc-200">
                      Default HSV Intervals
                    </div>
                    {appSettings.detection.default_ranges.map((range, idx) => (
                      <div
                        key={idx}
                        className="grid gap-3 rounded border border-surface-800 bg-surface-950/60 p-3 sm:grid-cols-2"
                      >
                        {(
                          [
                            ["h_min", "Hue Min", 179],
                            ["h_max", "Hue Max", 179],
                            ["s_min", "Saturation Min", 255],
                            ["s_max", "Saturation Max", 255],
                            ["v_min", "Value Min", 255],
                            ["v_max", "Value Max", 255],
                          ] as const
                        ).map(([field, label, max]) => (
                          <div key={field} className="space-y-0.5">
                            <div className="flex justify-between text-[11px] text-zinc-400">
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
                                handleDefaultRangeChange(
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
                </div>
              </div>
            )}

            {activeSection === "camera" && appSettings && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-base font-semibold text-zinc-100">
                      Camera Preferences
                    </h2>
                    <p className="text-xs text-zinc-400">
                      Requested defaults for new camera sessions. Opening
                      Settings never claims or starts the webcam.
                    </p>
                  </div>
                  <ScopeBadge label="Requires recalibration if changed mid-session" />
                </div>

                <div className="space-y-4 rounded-lg border border-surface-700/80 bg-surface-900 p-5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="font-medium text-zinc-200">
                      Preferred Camera Device
                    </span>
                    <div className="flex items-center gap-2">
                      <select
                        value={appSettings.camera.preferred_device_index}
                        onChange={(e) =>
                          void handlePatch({
                            camera: {
                              preferred_device_index: Number(e.target.value),
                            },
                          })
                        }
                        className="rounded border border-surface-700 bg-surface-950 px-3 py-1.5 text-zinc-200"
                      >
                        {cameraDevices.length === 0 ? (
                          <option value={0}>Camera 0 (Default)</option>
                        ) : (
                          cameraDevices.map((d) => (
                            <option key={d.index} value={d.index}>
                              {d.name} ({d.backend})
                            </option>
                          ))
                        )}
                      </select>
                      <button
                        type="button"
                        disabled={!isRunning || isProbingCameras}
                        onClick={() => void probeCameras()}
                        className="inline-flex items-center gap-1 rounded border border-surface-700 bg-surface-850 px-2.5 py-1.5 text-zinc-200 hover:bg-surface-800 disabled:opacity-40"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${
                            isProbingCameras ? "animate-spin" : ""
                          }`}
                        />
                        <span>Refresh</span>
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-3 border-t border-surface-800 pt-4">
                    <span className="font-medium text-zinc-200">
                      Requested Resolution
                    </span>
                    <select
                      value={`${appSettings.camera.preferred_width}x${appSettings.camera.preferred_height}`}
                      onChange={(e) => {
                        const [w, h] = e.target.value.split("x").map(Number);
                        void handlePatch({
                          camera: { preferred_width: w, preferred_height: h },
                        });
                      }}
                      className="rounded border border-surface-700 bg-surface-950 px-3 py-1.5 text-zinc-200"
                    >
                      {RESOLUTIONS.map((r) => (
                        <option
                          key={`${r.width}x${r.height}`}
                          value={`${r.width}x${r.height}`}
                        >
                          {r.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-center justify-between gap-3 border-t border-surface-800 pt-4">
                    <div>
                      <div className="font-medium text-zinc-200">
                        Requested Frame Rate
                      </div>
                      <div className="text-zinc-400">
                        Hardware and lighting determine the actual achievable
                        capture FPS.
                      </div>
                    </div>
                    <select
                      value={appSettings.camera.preferred_fps}
                      onChange={(e) =>
                        void handlePatch({
                          camera: { preferred_fps: Number(e.target.value) },
                        })
                      }
                      className="rounded border border-surface-700 bg-surface-950 px-3 py-1.5 text-zinc-200"
                    >
                      {FPS_LIST.map((fps) => (
                        <option key={fps} value={fps}>
                          {fps} FPS
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-2 border-t border-surface-800 pt-4">
                    <div className="font-medium text-zinc-200">
                      Current Hardware Status
                    </div>
                    <dl className="grid grid-cols-2 gap-y-1.5 rounded border border-surface-800 bg-surface-950/60 p-3">
                      <dt className="text-zinc-500">Camera State</dt>
                      <dd className="text-right text-zinc-200">
                        {cameraStatus?.running
                          ? `Active (${cameraStatus.owner ?? "live"} studio)`
                          : "Idle"}
                      </dd>
                      <dt className="text-zinc-500">Actual Resolution</dt>
                      <dd className="text-right font-mono text-zinc-200">
                        {cameraStatus?.width
                          ? `${cameraStatus.width} x ${cameraStatus.height}`
                          : "--"}
                      </dd>
                      <dt className="text-zinc-500">Driver Reported FPS</dt>
                      <dd className="text-right font-mono text-zinc-200">
                        {cameraStatus?.reported_fps
                          ? `${cameraStatus.reported_fps} FPS`
                          : "--"}
                      </dd>
                      <dt className="text-zinc-500">Measured Capture FPS</dt>
                      <dd className="text-right font-mono text-zinc-200">
                        {cameraStatus?.capture_fps
                          ? `${cameraStatus.capture_fps} FPS`
                          : "--"}
                      </dd>
                    </dl>
                  </div>
                </div>
              </div>
            )}

            {activeSection === "processing" && appSettings && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-base font-semibold text-zinc-100">
                      Processing &amp; Monitoring
                    </h2>
                    <p className="text-xs text-zinc-400">
                      Configure spatial component filtering and lighting-change
                      monitoring behaviour.
                    </p>
                  </div>
                  <ScopeBadge label="Applies immediately" />
                </div>

                <div className="space-y-4 rounded-lg border border-surface-700/80 bg-surface-900 p-5 text-xs">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="font-medium text-zinc-200">
                        Default Spatial Filtering
                      </div>
                      <div className="text-zinc-400">
                        Removes tiny isolated colour speckles using
                        connected-component analysis.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={
                        appSettings.processing.default_spatial_filtering_enabled
                      }
                      onChange={(e) =>
                        void handlePatch({
                          processing: {
                            default_spatial_filtering_enabled: e.target.checked,
                          },
                        })
                      }
                      className="h-4 w-4 accent-accent-500"
                    />
                  </div>

                  <div className="space-y-1 border-t border-surface-800 pt-4">
                    <div className="flex justify-between">
                      <span className="text-zinc-200">
                        Default Minimum Component Area
                      </span>
                      <span className="font-mono text-zinc-200">
                        {appSettings.processing.default_min_component_area} px
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={2500}
                      step={25}
                      value={appSettings.processing.default_min_component_area}
                      onChange={(e) =>
                        void handlePatch({
                          processing: {
                            default_min_component_area: Number(e.target.value),
                          },
                        })
                      }
                      className="w-full accent-accent-500"
                    />
                  </div>

                  <div className="space-y-1 border-t border-surface-800 pt-4">
                    <div className="flex justify-between">
                      <span className="text-zinc-200">
                        Default Minimum Area Ratio
                      </span>
                      <span className="font-mono text-zinc-200">
                        {appSettings.processing.default_min_area_ratio_percent}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={5}
                      step={0.1}
                      value={
                        appSettings.processing.default_min_area_ratio_percent
                      }
                      onChange={(e) =>
                        void handlePatch({
                          processing: {
                            default_min_area_ratio_percent: Number(
                              e.target.value
                            ),
                          },
                        })
                      }
                      className="w-full accent-accent-500"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-3 border-t border-surface-800 pt-4">
                    <div>
                      <div className="font-medium text-zinc-200">
                        Lighting-Change Monitoring
                      </div>
                      <div className="text-zinc-400">
                        Shows a non-blocking recalibration notice when room
                        lighting shifts significantly. Never modifies HSV
                        automatically.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={
                        appSettings.processing.lighting_monitoring_enabled
                      }
                      onChange={(e) =>
                        void handlePatch({
                          processing: {
                            lighting_monitoring_enabled: e.target.checked,
                          },
                        })
                      }
                      className="h-4 w-4 accent-accent-500"
                    />
                  </div>

                  <div className="grid gap-4 border-t border-surface-800 pt-4 sm:grid-cols-2">
                    <div className="space-y-1">
                      <div className="flex justify-between">
                        <span className="text-zinc-300">
                          Luminance Shift Threshold
                        </span>
                        <span className="font-mono text-zinc-200">
                          {appSettings.processing.lighting_luma_threshold}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={10}
                        max={60}
                        step={2}
                        value={appSettings.processing.lighting_luma_threshold}
                        onChange={(e) =>
                          void handlePatch({
                            processing: {
                              lighting_luma_threshold: Number(e.target.value),
                            },
                          })
                        }
                        className="w-full accent-accent-500"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between">
                        <span className="text-zinc-300">
                          Confirmation Frames
                        </span>
                        <span className="font-mono text-zinc-200">
                          {appSettings.processing.lighting_confirm_frames}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={2}
                        max={15}
                        value={appSettings.processing.lighting_confirm_frames}
                        onChange={(e) =>
                          void handlePatch({
                            processing: {
                              lighting_confirm_frames: Number(e.target.value),
                            },
                          })
                        }
                        className="w-full accent-accent-500"
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeSection === "profiles" && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-zinc-100">
                      Saved Colour Profiles
                    </h2>
                    <p className="text-xs text-zinc-400">
                      Manage profiles saved from Assisted Detection. Applying a
                      profile never overwrites its saved record.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <span className="text-zinc-400">Apply Target:</span>
                    <select
                      value={applyTarget}
                      onChange={(e) =>
                        setApplyTarget(e.target.value as StudioTarget)
                      }
                      className="rounded border border-surface-700 bg-surface-900 px-2.5 py-1 text-zinc-200"
                    >
                      <option value="live">Live Studio</option>
                      <option value="photo">Photo Studio</option>
                      <option value="video">Video Studio</option>
                    </select>
                  </div>
                </div>

                {savedProfiles.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-surface-700 bg-surface-900/50 p-8 text-center text-xs text-zinc-400">
                    No saved colour profiles yet. Open Assisted Detection in
                    Live, Photo, or Video Studio to generate and save a profile.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {savedProfiles.map((profile) => (
                      <div
                        key={profile.id}
                        className="space-y-2.5 rounded-lg border border-surface-700/80 bg-surface-900 p-4 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          {renamingId === profile.id ? (
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                value={renameValue}
                                onChange={(e) => setRenameValue(e.target.value)}
                                className="rounded border border-surface-700 bg-surface-950 px-2.5 py-1 text-zinc-100"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  void handleRenameProfile(profile.id)
                                }
                                className="rounded border border-surface-600 bg-surface-800 p-1 text-emerald-300"
                              >
                                <Check className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setRenamingId(null)}
                                className="rounded border border-surface-700 bg-surface-850 p-1 text-zinc-400"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ) : (
                            <div>
                              <div className="font-semibold text-zinc-100">
                                {profile.name}
                              </div>
                              <div className="text-[11px] text-zinc-500">
                                Schema v{profile.schema_version} · Updated{" "}
                                {profile.updated_at.slice(0, 10)}
                              </div>
                            </div>
                          )}

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={!isRunning}
                              onClick={() => void handleApplyProfile(profile)}
                              className="rounded border border-surface-600 bg-surface-800 px-2.5 py-1 font-medium text-zinc-200 hover:bg-surface-700 disabled:opacity-40"
                            >
                              Apply
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRenamingId(profile.id);
                                setRenameValue(profile.name);
                              }}
                              className="rounded border border-surface-700 bg-surface-850 p-1.5 text-zinc-400 hover:text-zinc-200"
                            >
                              <Edit2 className="h-3.5 w-3.5" />
                            </button>
                            {deletingId === profile.id ? (
                              <button
                                type="button"
                                onClick={() =>
                                  void handleDeleteProfile(profile.id)
                                }
                                className="rounded bg-rose-600 px-2 py-1 font-medium text-white hover:bg-rose-500"
                              >
                                Confirm Delete
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  if (confirmDestructive)
                                    setDeletingId(profile.id);
                                  else void handleDeleteProfile(profile.id);
                                }}
                                className="rounded border border-surface-700 bg-surface-850 p-1.5 text-zinc-400 hover:text-rose-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-2 font-mono text-[11px] text-zinc-400">
                          {profile.ranges.map((r, i) => (
                            <span
                              key={i}
                              className="rounded border border-surface-800 bg-surface-950 px-2 py-0.5"
                            >
                              H[{r.h_min}-{r.h_max}] S[{r.s_min}-{r.s_max}] V[
                              {r.v_min}-{r.v_max}]
                            </span>
                          ))}
                          <span className="rounded border border-surface-800 bg-surface-950 px-2 py-0.5">
                            Sens {profile.sensitivity}%
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeSection === "appearance" && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-base font-semibold text-zinc-100">
                      Appearance
                    </h2>
                    <p className="text-xs text-zinc-400">
                      Visual presentation for desktop studio work.
                    </p>
                  </div>
                  <ScopeBadge label="Active" />
                </div>

                <div className="space-y-3 rounded-lg border border-surface-700/80 bg-surface-900 p-5 text-xs">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="font-medium text-zinc-200">
                        Dark Neutral Theme
                      </div>
                      <div className="text-zinc-400">
                        Restrained dark-neutral surfaces designed to reduce
                        glare while reviewing camera feeds and colour masks.
                      </div>
                    </div>
                    <span className="rounded border border-accent-500/40 bg-accent-500/15 px-2.5 py-1 font-medium text-blue-200">
                      Active
                    </span>
                  </div>
                </div>
              </div>
            )}

            {activeSection === "about" && (
              <div className="space-y-5">
                <div>
                  <h2 className="text-base font-semibold text-zinc-100">
                    About Invisibility Studio
                  </h2>
                  <p className="text-xs text-zinc-400">
                    Application metadata, local CV runtime, and sidecar
                    diagnostics.
                  </p>
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-3 rounded-lg border border-surface-700/80 bg-surface-900 p-5 text-xs">
                    <div className="text-sm font-semibold text-zinc-100">
                      Application Info
                    </div>
                    <dl className="grid grid-cols-2 gap-y-2">
                      <dt className="text-zinc-500">Application</dt>
                      <dd className="text-zinc-200">Invisibility Studio</dd>
                      <dt className="text-zinc-500">Version</dt>
                      <dd className="font-mono text-zinc-200">
                        {appInfo?.version ?? "0.1.0"}
                      </dd>
                      <dt className="text-zinc-500">Desktop Shell</dt>
                      <dd className="font-mono text-zinc-200">
                        {appInfo
                          ? `Electron ${appInfo.electronVersion} (${appInfo.platform})`
                          : "Browser Preview"}
                      </dd>
                      <dt className="text-zinc-500">Distribution</dt>
                      <dd className="text-zinc-200">Open-source project</dd>
                    </dl>
                    <p className="border-t border-surface-800 pt-2.5 leading-relaxed text-zinc-400">
                      Open-source Windows desktop application for traditional
                      HSV colour-based invisibility cloak effects using OpenCV
                      and NumPy.
                    </p>
                  </div>

                  <div className="space-y-4 rounded-lg border border-surface-700/80 bg-surface-900 p-5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-zinc-100">
                        Python Sidecar &amp; Runtime
                      </span>
                      <button
                        type="button"
                        disabled={!isRunning}
                        onClick={() => void refreshHealth()}
                        className="inline-flex items-center gap-1 rounded border border-surface-700 bg-surface-850 px-2 py-1 text-zinc-300 hover:bg-surface-800 disabled:opacity-40"
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>Health</span>
                      </button>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={isRunning || isBusy}
                        onClick={() => void startBackend()}
                        className="inline-flex items-center gap-1 rounded bg-accent-600 px-2.5 py-1.5 font-medium text-white hover:bg-accent-500 disabled:opacity-40"
                      >
                        <Play className="h-3 w-3" />
                        <span>Start</span>
                      </button>
                      <button
                        type="button"
                        disabled={!isRunning || isBusy}
                        onClick={() => void stopBackend()}
                        className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 px-2.5 py-1.5 font-medium text-rose-200 hover:bg-rose-500/25 disabled:opacity-40"
                      >
                        <Square className="h-3 w-3" />
                        <span>Stop</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void restartBackend()}
                        className="inline-flex items-center gap-1 rounded border border-surface-700 bg-surface-850 px-2.5 py-1.5 font-medium text-zinc-200 hover:bg-surface-800 disabled:opacity-40"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>Restart</span>
                      </button>
                    </div>

                    <dl className="grid grid-cols-2 gap-y-1.5">
                      <dt className="text-zinc-500">Endpoint / PID</dt>
                      <dd className="font-mono text-zinc-200">
                        {backendStatus.baseUrl} ({backendStatus.pid ?? "--"})
                      </dd>
                      <dt className="text-zinc-500">Python</dt>
                      <dd className="font-mono text-zinc-200">
                        {backendHealth?.python_version ?? "--"}
                      </dd>
                      <dt className="text-zinc-500">OpenCV / NumPy</dt>
                      <dd className="font-mono text-zinc-200">
                        {backendHealth
                          ? `${backendHealth.opencv_version} / ${backendHealth.numpy_version}`
                          : "--"}
                      </dd>
                    </dl>
                  </div>
                </div>

                <div className="flex h-56 flex-col overflow-hidden rounded-lg border border-surface-700/80 bg-surface-900">
                  <div className="flex items-center gap-2 border-b border-surface-700/80 px-4 py-2 text-xs font-medium text-zinc-300">
                    <Terminal className="h-3.5 w-3.5 text-zinc-500" />
                    <span>Application &amp; Engine Logs</span>
                  </div>
                  <div className="flex-1 overflow-y-auto bg-surface-950 p-3 font-mono text-[11px] leading-relaxed">
                    {logs.length === 0 ? (
                      <div className="text-zinc-500">
                        No log entries recorded yet.
                      </div>
                    ) : (
                      logs.map((entry, index) => (
                        <div
                          key={`${entry.timestamp}-${index}`}
                          className="flex gap-2"
                        >
                          <span className="shrink-0 text-zinc-600">
                            {entry.timestamp.slice(11, 19)}
                          </span>
                          <span
                            className={`shrink-0 uppercase ${
                              entry.source === "python"
                                ? "text-sky-400"
                                : "text-zinc-400"
                            }`}
                          >
                            [{entry.source}]
                          </span>
                          <span
                            className={
                              entry.level === "error"
                                ? "text-rose-300"
                                : entry.level === "warn"
                                  ? "text-amber-300"
                                  : "text-zinc-300"
                            }
                          >
                            {entry.message}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
