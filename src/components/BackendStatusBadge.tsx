import type { BackendLifecycleState } from "../types/electron";

interface BackendStatusBadgeProps {
  state: BackendLifecycleState;
  port?: number;
  compact?: boolean;
}

const STATE_STYLES: Record<
  BackendLifecycleState,
  { label: string; dotClass: string; badgeClass: string }
> = {
  running: {
    label: "Engine Running",
    dotClass: "bg-emerald-400",
    badgeClass: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  },
  starting: {
    label: "Starting Engine",
    dotClass: "bg-amber-400 animate-pulse",
    badgeClass: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  },
  stopping: {
    label: "Stopping Engine",
    dotClass: "bg-amber-400",
    badgeClass: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  },
  stopped: {
    label: "Engine Stopped",
    dotClass: "bg-zinc-500",
    badgeClass: "border-zinc-700 bg-zinc-800/70 text-zinc-300",
  },
  error: {
    label: "Engine Error",
    dotClass: "bg-rose-400",
    badgeClass: "border-rose-500/30 bg-rose-500/10 text-rose-300",
  },
};

export function BackendStatusBadge({
  state,
  port,
  compact = false,
}: BackendStatusBadgeProps) {
  const style = STATE_STYLES[state];

  return (
    <span
      className={`inline-flex items-center gap-2 rounded-md border px-2.5 py-1 text-xs font-medium ${style.badgeClass}`}
    >
      <span className={`h-2 w-2 rounded-full ${style.dotClass}`} />
      <span>{style.label}</span>
      {!compact && port && state === "running" && (
        <span className="font-mono text-[11px] opacity-75">:{port}</span>
      )}
    </span>
  );
}
