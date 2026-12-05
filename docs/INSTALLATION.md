# Installation Guide

## Windows Release Installation (End Users)

Pre-built Windows x64 packages are published on the GitHub Releases page and do not require Python, Node.js, or FFmpeg to be installed separately:

- **Windows Installer (`Invisibility Studio-<version>-win-x64.exe`)**: Standard NSIS installer with Start Menu and Desktop shortcuts. User settings and colour profiles are stored in `%APPDATA%\invisibility-studio\data\` and preserved across upgrades and uninstalls.
- **Portable Archive (`Invisibility Studio-<version>-win-x64.zip`)**: Extract anywhere and run `Invisibility Studio.exe`.

## Development / Source Installation

### Requirements

- **OS:** Windows 10 or Windows 11 (64-bit)
- **Python:** 3.12.x (`python --version`)
- **Node.js:** 20.x or newer (`node --version`)
- **Webcam:** Optional for launch; required for live preview in Live Studio

### Steps

1. Clone or open the repository root.
2. Run `npm install`.
3. Create the backend virtual environment:
   ```powershell
   python -m venv backend\.venv
   .\backend\.venv\Scripts\pip.exe install -r backend\requirements.txt -r backend\requirements-dev.txt
   ```
4. Build and launch:
   ```powershell
   npm run build
   npm start
   ```
