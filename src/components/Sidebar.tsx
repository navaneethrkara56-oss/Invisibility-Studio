import {
  Camera,
  Film,
  Home,
  Image as ImageIcon,
  Settings,
  ShieldCheck,
} from "lucide-react";
import { useAppStore, type StudioPage } from "../store/appStore";
import { BackendStatusBadge } from "./BackendStatusBadge";

interface NavItem {
  id: StudioPage;
  label: string;
  icon: typeof Home;
}

const NAV_ITEMS: NavItem[] = [
  { id: "home", label: "Home", icon: Home },
  { id: "live", label: "Live Studio", icon: Camera },
  { id: "photo", label: "Photo Studio", icon: ImageIcon },
  { id: "video", label: "Video Studio", icon: Film },
  { id: "settings", label: "Settings", icon: Settings },
];

export function Sidebar() {
  const activePage = useAppStore((s) => s.activePage);
  const setActivePage = useAppStore((s) => s.setActivePage);
  const backendStatus = useAppStore((s) => s.backendStatus);

  return (
    <aside className="flex w-60 shrink-0 flex-col border-r border-surface-700/80 bg-surface-900">
      <div className="flex items-center gap-2.5 border-b border-surface-700/80 px-4 py-4">
        <div className="flex h-8 w-8 items-center justify-center rounded-md border border-surface-600 bg-surface-800 text-zinc-100">
          <ShieldCheck className="h-4 w-4 text-accent-500" />
        </div>
        <div>
          <div className="text-sm font-semibold tracking-tight text-zinc-100">
            Invisibility Studio
          </div>
          <div className="text-[11px] text-zinc-400">Offline CV Engine</div>
        </div>
      </div>

      <nav className="flex-1 space-y-1 p-3">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activePage === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActivePage(item.id)}
              className={`flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm font-medium transition-colors ${
                isActive
                  ? "bg-surface-800 text-zinc-100 ring-1 ring-surface-600"
                  : "text-zinc-400 hover:bg-surface-850 hover:text-zinc-200"
              }`}
            >
              <Icon
                className={`h-4 w-4 ${
                  isActive ? "text-accent-500" : "text-zinc-500"
                }`}
              />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="border-t border-surface-700/80 p-3">
        <button
          type="button"
          onClick={() => setActivePage("settings")}
          className="flex w-full flex-col gap-1.5 rounded-md border border-surface-700/80 bg-surface-950/60 p-2.5 text-left transition-colors hover:border-surface-600"
        >
          <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
            Python Sidecar
          </div>
          <BackendStatusBadge
            state={backendStatus.state}
            port={backendStatus.port}
          />
        </button>
      </div>
    </aside>
  );
}
