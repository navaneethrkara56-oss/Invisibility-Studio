import { app, BrowserWindow, dialog, ipcMain } from "electron";
import path from "node:path";
import { BackendStatusInfo, LogEntry, PythonManager } from "./pythonManager";

const PROJECT_ROOT = path.resolve(__dirname, "..");

let mainWindow: BrowserWindow | null = null;
const pythonManager = new PythonManager({
  projectRoot: PROJECT_ROOT,
  isPackaged: app.isPackaged,
  resourcesPath: process.resourcesPath,
  userDataDir: app.getPath("userData"),
});

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: "#0b0d10",
    title: "Invisibility Studio",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    win.loadURL(devServerUrl);
  } else {
    win.loadFile(path.join(PROJECT_ROOT, "dist", "index.html"));
  }

  win.on("closed", () => {
    mainWindow = null;
  });

  return win;
}

function registerIpcHandlers(): void {
  ipcMain.handle("app:info", () => ({
    name: app.getName(),
    version: app.getVersion(),
    platform: process.platform,
    electronVersion: process.versions.electron,
  }));

  ipcMain.handle("backend:status", () => pythonManager.getStatus());
  ipcMain.handle("backend:start", () => pythonManager.start());
  ipcMain.handle("backend:stop", () => pythonManager.stop());
  ipcMain.handle("backend:restart", () => pythonManager.restart());
  ipcMain.handle("backend:logs", () => pythonManager.getLogs());

  ipcMain.handle("dialog:open-image", async (_event, title?: string) => {
    if (!mainWindow) return { canceled: true, filePath: null };
    const result = await dialog.showOpenDialog(mainWindow, {
      title: title || "Select Image",
      properties: ["openFile"],
      filters: [
        {
          name: "Supported Images",
          extensions: ["jpg", "jpeg", "png", "bmp", "webp"],
        },
      ],
    });
    return {
      canceled: result.canceled || result.filePaths.length === 0,
      filePath: result.filePaths[0] ?? null,
    };
  });

  ipcMain.handle(
    "dialog:save-image",
    async (_event, format: "png" | "jpeg" = "png", defaultDir?: string | null) => {
      if (!mainWindow) return { canceled: true, filePath: null };
      const isJpeg = format === "jpeg";
      const fileName = isJpeg
        ? "invisibility-composite.jpg"
        : "invisibility-composite.png";
      const result = await dialog.showSaveDialog(mainWindow, {
        title: "Export Processed Image",
        defaultPath: defaultDir ? path.join(defaultDir, fileName) : fileName,
        filters: isJpeg
          ? [{ name: "JPEG Image", extensions: ["jpg", "jpeg"] }]
          : [{ name: "PNG Image", extensions: ["png"] }],
      });
      return {
        canceled: result.canceled || !result.filePath,
        filePath: result.filePath ?? null,
      };
    }
  );

  ipcMain.handle("dialog:open-video", async () => {
    if (!mainWindow) return { canceled: true, filePath: null };
    const result = await dialog.showOpenDialog(mainWindow, {
      title: "Select Foreground Video",
      properties: ["openFile"],
      filters: [
        {
          name: "Supported Videos",
          extensions: ["mp4", "mov", "avi", "mkv", "webm"],
        },
      ],
    });
    return {
      canceled: result.canceled || result.filePaths.length === 0,
      filePath: result.filePaths[0] ?? null,
    };
  });

  ipcMain.handle(
    "dialog:save-video",
    async (_event, defaultDir?: string | null) => {
      if (!mainWindow) return { canceled: true, filePath: null };
      const fileName = "invisibility-video.mp4";
      const result = await dialog.showSaveDialog(mainWindow, {
        title: "Export Processed Video",
        defaultPath: defaultDir ? path.join(defaultDir, fileName) : fileName,
        filters: [{ name: "MP4 Video", extensions: ["mp4"] }],
      });
      return {
        canceled: result.canceled || !result.filePath,
        filePath: result.filePath ?? null,
      };
    }
  );

  ipcMain.handle("dialog:open-directory", async () => {
    if (!mainWindow) return { canceled: true, dirPath: null };
    const result = await dialog.showOpenDialog(mainWindow, {
      title: "Select Default Export Folder",
      properties: ["openDirectory", "createDirectory"],
    });
    return {
      canceled: result.canceled || result.filePaths.length === 0,
      dirPath: result.filePaths[0] ?? null,
    };
  });

  pythonManager.on("status", (status: BackendStatusInfo) => {
    mainWindow?.webContents.send("backend:status-changed", status);
  });

  pythonManager.on("log", (entry: LogEntry) => {
    mainWindow?.webContents.send("backend:log", entry);
  });
}

app.whenReady().then(async () => {
  registerIpcHandlers();
  mainWindow = createMainWindow();
  await pythonManager.start();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createMainWindow();
    }
  });
});

let isQuitting = false;
app.on("before-quit", async (event) => {
  if (isQuitting) return;
  event.preventDefault();
  isQuitting = true;
  await pythonManager.stop();
  app.quit();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
