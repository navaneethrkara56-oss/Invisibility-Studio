export type BackendLifecycleState =
  | "stopped"
  | "starting"
  | "running"
  | "stopping"
  | "error";

export interface BackendStatusInfo {
  state: BackendLifecycleState;
  pid: number | null;
  port: number;
  baseUrl: string;
  error: string | null;
  lastCheckedAt: string;
}

export interface LogEntry {
  timestamp: string;
  source: "electron" | "python";
  level: "info" | "warn" | "error";
  message: string;
}

export interface AppInfo {
  name: string;
  version: string;
  platform: string;
  electronVersion: string;
}

export interface ElectronAPI {
  getAppInfo: () => Promise<AppInfo>;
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

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}
