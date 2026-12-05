import { useEffect } from "react";
import { Sidebar } from "./components/Sidebar";
import { HomePage } from "./pages/HomePage";
import { LiveStudioPage } from "./pages/LiveStudioPage";
import { PhotoStudioPage } from "./pages/PhotoStudioPage";
import { SettingsPage } from "./pages/SettingsPage";
import { VideoStudioPage } from "./pages/VideoStudioPage";
import { useAppStore } from "./store/appStore";

export function App() {
  const activePage = useAppStore((s) => s.activePage);
  const initDesktopBridge = useAppStore((s) => s.initDesktopBridge);

  useEffect(() => {
    const cleanup = initDesktopBridge();
    return cleanup;
  }, [initDesktopBridge]);

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-surface-950 text-zinc-100">
      <Sidebar />
      <main className="min-w-0 flex-1 overflow-y-auto">
        {activePage === "home" && <HomePage />}
        {activePage === "live" && <LiveStudioPage />}
        {activePage === "photo" && <PhotoStudioPage />}
        {activePage === "video" && <VideoStudioPage />}
        {activePage === "settings" && <SettingsPage />}
      </main>
    </div>
  );
}

export default App;
