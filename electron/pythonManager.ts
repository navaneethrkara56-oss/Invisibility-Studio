import { ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { EventEmitter } from "node:events";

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

const DEFAULT_PORT = 8765;
const MAX_LOG_LINES = 200;

function isPortAvailable(port: number, host = "127.0.0.1"): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => {
      server.close(() => resolve(true));
    });
    server.listen(port, host);
  });
}

async function findAvailablePort(preferredPort: number): Promise<number> {
  for (let offset = 0; offset < 20; offset += 1) {
    const candidate = preferredPort + offset;
    if (await isPortAvailable(candidate)) {
      return candidate;
    }
  }
  return preferredPort;
}

function checkHealthHttp(port: number, timeoutMs = 1500): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get(
      {
        hostname: "127.0.0.1",
        port,
        path: "/health",
        timeout: timeoutMs,
      },
      (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      }
    );
    req.on("error", () => resolve(false));
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
  });
}

export class PythonManager extends EventEmitter {
  private process: ChildProcess | null = null;
  private state: BackendLifecycleState = "stopped";
  private port: number = DEFAULT_PORT;
  private error: string | null = null;
  private logs: LogEntry[] = [];
  private intentionalStop = false;
  private readonly projectRoot: string;
  private readonly logDir: string;
  private readonly userDataDir: string;
  private readonly isPackaged: boolean;
  private readonly resourcesPath: string;

  constructor(options: {
    projectRoot: string;
    isPackaged: boolean;
    resourcesPath: string;
    userDataDir: string;
  }) {
    super();
    this.projectRoot = options.projectRoot;
    this.isPackaged = options.isPackaged;
    this.resourcesPath = options.resourcesPath;
    this.userDataDir = options.userDataDir;
    this.logDir = this.isPackaged
      ? path.join(this.userDataDir, "logs")
      : path.join(this.projectRoot, "logs");
    fs.mkdirSync(this.logDir, { recursive: true });
  }

  private appendLog(
    source: "electron" | "python",
    level: "info" | "warn" | "error",
    message: string
  ): void {
    const trimmed = message.trim();
    if (!trimmed) return;

    const entry: LogEntry = {
      timestamp: new Date().toISOString(),
      source,
      level,
      message: trimmed,
    };
    this.logs.push(entry);
    if (this.logs.length > MAX_LOG_LINES) {
      this.logs.shift();
    }
    this.emit("log", entry);

    try {
      const line = `${entry.timestamp} | ${level.toUpperCase()} | ${source} | ${trimmed}\n`;
      fs.appendFileSync(path.join(this.logDir, "electron.log"), line, "utf-8");
    } catch {
      // Ignore file-write errors so logging never crashes the app.
    }
  }

  private setState(
    state: BackendLifecycleState,
    error: string | null = null
  ): void {
    this.state = state;
    this.error = error;
    this.emit("status", this.getStatus());
  }

  private resolvePythonExecutable(): string {
    const venvWin = path.join(
      this.projectRoot,
      "backend",
      ".venv",
      "Scripts",
      "python.exe"
    );
    if (fs.existsSync(venvWin)) {
      return venvWin;
    }
    const venvPosix = path.join(
      this.projectRoot,
      "backend",
      ".venv",
      "bin",
      "python"
    );
    if (fs.existsSync(venvPosix)) {
      return venvPosix;
    }
    return "python";
  }

  public getStatus(): BackendStatusInfo {
    return {
      state: this.state,
      pid: this.process?.pid ?? null,
      port: this.port,
      baseUrl: `http://127.0.0.1:${this.port}`,
      error: this.error,
      lastCheckedAt: new Date().toISOString(),
    };
  }

  public getLogs(): LogEntry[] {
    return [...this.logs];
  }

  public async start(): Promise<BackendStatusInfo> {
    if (this.state === "running" || this.state === "starting") {
      return this.getStatus();
    }

    this.intentionalStop = false;
    this.port = await findAvailablePort(DEFAULT_PORT);
    this.setState("starting", null);

    const ffmpegDir = this.isPackaged
      ? path.join(this.resourcesPath, "ffmpeg")
      : path.join(this.projectRoot, "vendor", "ffmpeg");

    const envVars: NodeJS.ProcessEnv = {
      ...process.env,
      PYTHONUNBUFFERED: "1",
      INVISIBILITY_BACKEND_HOST: "127.0.0.1",
      INVISIBILITY_BACKEND_PORT: String(this.port),
      INVISIBILITY_LOG_DIR: this.logDir,
      INVISIBILITY_FFMPEG_DIR: ffmpegDir,
    };

    if (this.isPackaged) {
      const profileDir = path.join(this.userDataDir, "data");
      fs.mkdirSync(profileDir, { recursive: true });
      envVars.INVISIBILITY_PROFILE_DIR = profileDir;
    }

    let command: string;
    let args: string[];
    let cwd: string;

    if (this.isPackaged) {
      const packagedExe = path.join(
        this.resourcesPath,
        "backend",
        "invisibility-engine.exe"
      );
      if (!fs.existsSync(packagedExe)) {
        const msg = `Packaged Python engine not found at ${packagedExe}`;
        this.appendLog("electron", "error", msg);
        this.setState("error", msg);
        return this.getStatus();
      }
      command = packagedExe;
      args = ["--host", "127.0.0.1", "--port", String(this.port)];
      cwd = path.dirname(packagedExe);
    } else {
      const pythonExe = this.resolvePythonExecutable();
      const backendEntry = path.join(this.projectRoot, "backend", "main.py");
      const backendDir = path.join(this.projectRoot, "backend");

      if (!fs.existsSync(backendEntry)) {
        const msg = `Python backend entrypoint not found at ${backendEntry}`;
        this.appendLog("electron", "error", msg);
        this.setState("error", msg);
        return this.getStatus();
      }
      command = pythonExe;
      args = [backendEntry, "--host", "127.0.0.1", "--port", String(this.port)];
      cwd = backendDir;
    }

    this.appendLog(
      "electron",
      "info",
      `Starting Python backend (${command}) on 127.0.0.1:${this.port}`
    );

    const child = spawn(command, args, {
      cwd,
      env: envVars,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });

    this.process = child;

    child.stdout?.on("data", (chunk: Buffer) => {
      for (const line of chunk.toString("utf-8").split(/\r?\n/)) {
        if (line.trim()) {
          this.appendLog("python", "info", line);
        }
      }
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      for (const line of chunk.toString("utf-8").split(/\r?\n/)) {
        if (line.trim()) {
          const level = line.includes("ERROR") ? "error" : "info";
          this.appendLog("python", level, line);
        }
      }
    });

    child.on("error", (err) => {
      const msg = `Failed to spawn Python backend: ${err.message}`;
      this.appendLog("electron", "error", msg);
      this.process = null;
      this.setState("error", msg);
    });

    child.on("exit", (code, signal) => {
      this.process = null;
      if (this.intentionalStop) {
        this.appendLog(
          "electron",
          "info",
          `Python backend stopped cleanly (code=${code ?? "null"})`
        );
        this.setState("stopped", null);
      } else {
        const msg = `Python backend exited unexpectedly (code=${code ?? "null"}, signal=${signal ?? "none"})`;
        this.appendLog("electron", "error", msg);
        this.setState("error", msg);
      }
    });

    const healthy = await this.waitForHealth(15000);
    if (healthy && this.process) {
      this.appendLog("electron", "info", "Python backend health check passed");
      this.setState("running", null);
    } else if (!this.intentionalStop) {
      const msg = "Python backend did not respond to /health within 15 seconds.";
      this.appendLog("electron", "error", msg);
      await this.stop();
      this.setState("error", msg);
    }

    return this.getStatus();
  }

  private async waitForHealth(timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (!this.process || this.intentionalStop) {
        return false;
      }
      const ok = await checkHealthHttp(this.port, 1000);
      if (ok) {
        return true;
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    return false;
  }

  public async stop(): Promise<BackendStatusInfo> {
    const child = this.process;
    if (!child) {
      this.setState("stopped", null);
      return this.getStatus();
    }

    this.intentionalStop = true;
    this.setState("stopping", null);
    this.appendLog("electron", "info", `Stopping Python backend (PID ${child.pid})`);

    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };

      child.once("exit", finish);

      try {
        child.kill("SIGTERM");
      } catch {
        // Ignore if already exited.
      }

      setTimeout(() => {
        if (!settled && child.pid) {
          this.appendLog(
            "electron",
            "warn",
            `Force terminating Python backend PID ${child.pid}`
          );
          if (process.platform === "win32") {
            const killer = spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
              windowsHide: true,
            });
            killer.on("exit", finish);
            setTimeout(finish, 1500);
          } else {
            try {
              child.kill("SIGKILL");
            } catch {
              // Ignore
            }
            finish();
          }
        }
      }, 3000);
    });

    this.process = null;
    this.setState("stopped", null);
    return this.getStatus();
  }

  public async restart(): Promise<BackendStatusInfo> {
    this.appendLog("electron", "info", "Restarting Python backend...");
    await this.stop();
    await new Promise((r) => setTimeout(r, 250));
    return this.start();
  }
}
