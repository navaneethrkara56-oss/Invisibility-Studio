import { useState } from "react";
import { Bookmark, Check, Edit2, Trash2, X } from "lucide-react";
import {
  backendClient,
  type SavedColorProfile,
  type StudioTarget,
} from "../services/backendClient";
import { useAppStore } from "../store/appStore";

interface SavedProfilesBarProps {
  studio: StudioTarget;
  disabled?: boolean;
  onApplied: () => void | Promise<void>;
}

export function SavedProfilesBar({
  studio,
  disabled = false,
  onApplied,
}: SavedProfilesBarProps) {
  const backendStatus = useAppStore((s) => s.backendStatus);
  const savedProfiles = useAppStore((s) => s.savedProfiles);
  const fetchSavedProfiles = useAppStore((s) => s.fetchSavedProfiles);

  const [selectedId, setSelectedId] = useState<string>("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [error, setError] = useState<string | null>(null);

  const baseUrl = backendStatus.baseUrl;
  const activeProfile: SavedColorProfile | undefined =
    savedProfiles.find((p) => p.id === selectedId) ?? savedProfiles[0];

  const handleApply = async (profile: SavedColorProfile) => {
    setError(null);
    try {
      await backendClient.applyProfileToStudio(baseUrl, {
        studio,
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
      await onApplied();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to apply profile.");
    }
  };

  const handleRenameSubmit = async (profileId: string) => {
    const clean = renameValue.trim();
    if (!clean) return;
    setError(null);
    try {
      await backendClient.renameProfile(baseUrl, profileId, clean);
      setRenamingId(null);
      await fetchSavedProfiles();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to rename profile.");
    }
  };

  const handleDelete = async (profileId: string) => {
    setError(null);
    try {
      await backendClient.deleteProfile(baseUrl, profileId);
      if (selectedId === profileId) setSelectedId("");
      await fetchSavedProfiles();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete profile.");
    }
  };

  if (savedProfiles.length === 0) {
    return (
      <div className="border-t border-surface-800 pt-2.5 text-[11px] text-zinc-500">
        No saved colour profiles yet. Use Assisted Detection to create and save
        one.
      </div>
    );
  }

  return (
    <div className="space-y-2 border-t border-surface-800 pt-2.5">
      <div className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-400">
        <Bookmark className="h-3 w-3" />
        <span>Saved Profiles</span>
      </div>

      {error && <div className="text-[11px] text-rose-300">{error}</div>}

      {renamingId && activeProfile?.id === renamingId ? (
        <div className="flex gap-1.5">
          <input
            type="text"
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            className="min-w-0 flex-1 rounded border border-surface-700 bg-surface-950 px-2 py-1 text-xs text-zinc-100"
          />
          <button
            type="button"
            onClick={() => void handleRenameSubmit(renamingId)}
            className="rounded border border-surface-600 bg-surface-800 p-1 text-emerald-300 hover:bg-surface-700"
          >
            <Check className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setRenamingId(null)}
            className="rounded border border-surface-700 bg-surface-850 p-1 text-zinc-400 hover:text-zinc-200"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-1.5">
          <select
            aria-label="Saved colour profile"
            disabled={disabled}
            value={activeProfile?.id ?? ""}
            onChange={(e) => setSelectedId(e.target.value)}
            className="min-w-0 flex-1 rounded border border-surface-700 bg-surface-950 px-2 py-1 text-xs text-zinc-200 disabled:opacity-40"
          >
            {savedProfiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          {activeProfile && (
            <>
              <button
                type="button"
                disabled={disabled}
                onClick={() => void handleApply(activeProfile)}
                className="rounded border border-surface-600 bg-surface-800 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-surface-700 disabled:opacity-40"
              >
                Load
              </button>
              <button
                type="button"
                disabled={disabled}
                title="Rename profile"
                onClick={() => {
                  setRenamingId(activeProfile.id);
                  setRenameValue(activeProfile.name);
                }}
                className="rounded border border-surface-700 bg-surface-850 p-1 text-zinc-400 hover:text-zinc-200 disabled:opacity-40"
              >
                <Edit2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={disabled}
                title="Delete profile"
                onClick={() => void handleDelete(activeProfile.id)}
                className="rounded border border-surface-700 bg-surface-850 p-1 text-zinc-400 hover:text-rose-400 disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
