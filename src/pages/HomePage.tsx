import {
  AlertTriangle,
  ArrowRight,
  Camera,
  Cpu,
  Film,
  Image as ImageIcon,
  Settings,
} from "lucide-react";
import { useAppStore, type StudioPage } from "../store/appStore";
import { BackendStatusBadge } from "../components/BackendStatusBadge";

interface WorkspaceCard {
  id: StudioPage;
  title: string;
  description: string;
  status: string;
  icon: typeof Camera;
}

const WORKSPACES: WorkspaceCard[] = [
  {
    id: "live",
    title: "Live Studio",
    description:
      "Connect to your local webcam through the Python OpenCV engine and view the live camera stream.",
    status: "Milestone 1: Live Preview",
    icon: Camera,
  },
  {
    id: "photo",
    title: "Photo Studio",
    description:
      "Import a foreground photo and matching clean background reference to export an invisibility-composited image.",
    status: "Planned: Milestone 6",
    icon: ImageIcon,
  },
  {
    id: "video",
    title: "Video Studio",
    description:
      "Import a foreground video and matching clean background reference to export a processed video.",
    status: "Planned: Milestone 6",
    icon: Film,
  },
  {
    id: "settings",
    title: "Settings & Engine",
    description:
      "Inspect Python sidecar health, start/stop/restart the local CV engine, and review live logs.",
    status: "Active",
    icon: Settings,
  },
];

export function HomePage() {
  const setActivePage = useAppStore((s) => s.setActivePage);
  const backendStatus = useAppStore((s) => s.backendStatus);
  const backendHealth = useAppStore((s) => s.backendHealth);

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-8">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-surface-700/80 pb-6">
        <div className="space-y-1.5">
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">
            Invisibility Studio
          </h1>
          <p className="max-w-2xl text-sm text-zinc-400">
            Local desktop application for traditional HSV colour-based
            background replacement using OpenCV and NumPy. All processing runs
            offline on your computer.
          </p>
        </div>
        <BackendStatusBadge
          state={backendStatus.state}
          port={backendStatus.port}
        />
      </header>

      <section className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-4">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
          <div className="space-y-1 text-sm">
            <div className="font-medium text-amber-200">
              Static Camera Requirement
            </div>
            <p className="text-zinc-300">
              Keep your camera completely stationary after capturing the
              background. Camera movement can cause incorrect background
              replacement. Recalibrate if the camera position changes.
            </p>
          </div>
        </div>
      </section>

      <section className="grid gap-4 sm:grid-cols-2">
        {WORKSPACES.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActivePage(item.id)}
              className="group flex flex-col justify-between rounded-lg border border-surface-700/80 bg-surface-900 p-5 text-left transition-colors hover:border-surface-600 hover:bg-surface-850"
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex h-9 w-9 items-center justify-center rounded-md border border-surface-700 bg-surface-800 text-zinc-200">
                    <Icon className="h-4 w-4 text-accent-500" />
                  </div>
                  <span className="rounded border border-surface-700 bg-surface-950 px-2 py-0.5 text-[11px] font-medium text-zinc-400">
                    {item.status}
                  </span>
                </div>
                <div>
                  <h2 className="text-base font-semibold text-zinc-100">
                    {item.title}
                  </h2>
                  <p className="mt-1 text-sm leading-relaxed text-zinc-400">
                    {item.description}
                  </p>
                </div>
              </div>

              <div className="mt-5 flex items-center gap-1.5 text-xs font-medium text-accent-500 group-hover:text-blue-400">
                <span>Open {item.title}</span>
                <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
              </div>
            </button>
          );
        })}
      </section>

      <section className="rounded-lg border border-surface-700/80 bg-surface-900 p-4">
        <div className="flex flex-wrap items-center justify-between gap-4 text-xs text-zinc-400">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-zinc-500" />
            <span>
              Engine:{" "}
              <span className="text-zinc-200">
                {backendHealth
                  ? `Python ${backendHealth.python_version} · OpenCV ${backendHealth.opencv_version} · NumPy ${backendHealth.numpy_version}`
                  : "Waiting for Python engine"}
              </span>
            </span>
          </div>
          <span className="font-mono text-zinc-500">
            {backendStatus.baseUrl}
          </span>
        </div>
      </section>
    </div>
  );
}
