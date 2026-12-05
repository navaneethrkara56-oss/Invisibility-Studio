import { contextBridge, ipcRenderer } from "electron";
import type { BackendStatusInfo, LogEntry } from "./pythonManager";

export interface ElectronAPI {
  getAppInfo: () => Promise<{
    name: string;
    version: string;
    platform: string;
    electronVersion: string;
  }>;
  getBackendStatus: () => Promise<BackendStatusInfo>;
  startBackend: () => Promise<BackendStatusInfo>;
  stopBackend: () => Promise<BackendStatusInfo>;
  restartBackend: () => Promise<BackendStatusInfo>;
  getBackendLogs: () => Promise<LogEntry[]>;
  onBackendStatus: (callback: (status: BackendStatusInfo) => void) => () => void;
  onBackendLog: (callback: (entry: LogEntry) => void) => () => void;
  openImageDialog: (title?: string) => Promise<{ canceled: boolean; filePath: string | null }>;
  saveImageDialog: (format?: "png" | "jpeg", defaultDir?: string | null) => Promise<{ canceled: boolean; filePath: string | null }>;
  openVideoDialog: () => Promise<{ canceled: boolean; filePath: string | null }>;
  saveVideoDialog: (defaultDir?: string | null) => Promise<{ canceled: boolean; filePath: string | null }>;
  openDirectoryDialog: () => Promise<{ canceled: boolean; dirPath: string | null }>;
}

const api: ElectronAPI = {
  getAppInfo: () => ipcRenderer.invoke("app:info"),
  getBackendStatus: () => ipcRenderer.invoke("backend:status"),
  startBackend: () => ipcRenderer.invoke("backend:start"),
  stopBackend: () => ipcRenderer.invoke("backend:stop"),
  restartBackend: () => ipcRenderer.invoke("backend:restart"),
  getBackendLogs: () => ipcRenderer.invoke("backend:logs"),
  onBackendStatus: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, status: BackendStatusInfo) =>
      callback(status);
    ipcRenderer.on("backend:status-changed", listener);
    return () => ipcRenderer.removeListener("backend:status-changed", listener);
  },
  onBackendLog: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, entry: LogEntry) =>
      callback(entry);
    ipcRenderer.on("backend:log", listener);
    return () => ipcRenderer.removeListener("backend:log", listener);
  },
  openImageDialog: (title) => ipcRenderer.invoke("dialog:open-image", title),
  saveImageDialog: (format, defaultDir) => ipcRenderer.invoke("dialog:save-image", format, defaultDir),
  openVideoDialog: () => ipcRenderer.invoke("dialog:open-video"),
  saveVideoDialog: (defaultDir) => ipcRenderer.invoke("dialog:save-video", defaultDir),
  openDirectoryDialog: () => ipcRenderer.invoke("dialog:open-directory"),
};

contextBridge.exposeInMainWorld("electronAPI", api);
