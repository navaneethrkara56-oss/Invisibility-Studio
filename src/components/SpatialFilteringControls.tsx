import { AlertTriangle } from "lucide-react";
import type { InterferenceAnalysis } from "../services/backendClient";

interface SpatialFilteringControlsProps {
  enabled: boolean;
  minComponentArea: number;
  disabled?: boolean;
  interference?: InterferenceAnalysis | null;
  onToggleEnabled: (enabled: boolean) => void;
  onChangeMinArea: (area: number) => void;
}

export function SpatialFilteringControls({
  enabled,
  minComponentArea,
  disabled = false,
  interference,
  onToggleEnabled,
  onChangeMinArea,
}: SpatialFilteringControlsProps) {
  return (
    <div className="space-y-3 border-t border-surface-800 pt-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-zinc-300">
          Spatial Filtering
        </span>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onToggleEnabled(!enabled)}
          className={`rounded border px-2 py-0.5 text-[11px] font-medium transition-colors disabled:opacity-40 ${
            enabled
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
              : "border-zinc-700 bg-surface-950 text-zinc-400"
          }`}
        >
          {enabled ? "Filtered" : "Unfiltered"}
        </button>
      </div>

      <div className="space-y-1">
        <div className="flex justify-between text-xs">
          <span className="text-zinc-400">Minimum Region Area</span>
          <span className="font-mono text-zinc-200">{minComponentArea} px</span>
        </div>
        <input
          type="range"
          min={0}
          max={2500}
          step={25}
          value={minComponentArea}
          disabled={disabled || !enabled}
          onChange={(e) => onChangeMinArea(Number(e.target.value))}
          className="w-full accent-accent-500 disabled:opacity-40"
        />
      </div>

      {interference && (
        <div className="space-y-2 rounded border border-surface-800 bg-surface-950/60 p-2.5 text-[11px]">
          <div className="flex justify-between text-zinc-400">
            <span>Detected Regions</span>
            <span className="font-mono text-zinc-200">
              {interference.component_count}
              {interference.removed_component_count > 0
                ? ` (${interference.removed_component_count} filtered)`
                : ""}
            </span>
          </div>

          {interference.interference_warning &&
            interference.interference_message && (
              <div className="flex items-start gap-2 rounded border border-amber-500/30 bg-amber-500/10 p-2 text-amber-200">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span className="leading-relaxed">
                  {interference.interference_message}
                </span>
              </div>
            )}
        </div>
      )}
    </div>
  );
}
