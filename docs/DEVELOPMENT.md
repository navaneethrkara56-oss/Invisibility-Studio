# Development Guide

## Prerequisites

- Windows 10/11
- Node.js 20+ and npm
- Python 3.12+

## Initial Setup

```powershell
# Install Node/Electron dependencies
npm install

# Create Python virtual environment and install backend dependencies
python -m venv backend\.venv
.\backend\.venv\Scripts\pip.exe install -r backend\requirements.txt -r backend\requirements-dev.txt
```

## Running in Development

```powershell
npm run dev
```

This starts the Vite dev server on `http://127.0.0.1:5173` and launches Electron, which automatically starts the Python FastAPI backend on `http://127.0.0.1:8765`.

## Building and Running Production Output

```powershell
npm run typecheck
npm run build
npm start
```

## Running Tests

```powershell
# Python backend unit & API tests
npm run test:backend

# TypeScript checks
npm run typecheck
```

## Logs

- Electron and Python sidecar logs are written to `logs/electron.log` and `logs/backend.log`, and are also visible live in **Settings & Engine**.
