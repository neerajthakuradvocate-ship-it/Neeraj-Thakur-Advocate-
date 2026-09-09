# Judgement Pro — Windows Desktop Packaging (D:\JudgementPro)

The Judgement Pro web app you tested in the browser is the exact same product that runs inside the desktop installer. On Windows, everything is bundled to run **fully offline** from `D:\JudgementPro`.

This document explains how to package and install the web app as a Windows 10/11 desktop application.

## Recommended Approach: Tauri + Inno Setup

Tauri produces a small (~10 MB) native Windows shell that hosts the React frontend using the system WebView2 runtime. The FastAPI backend runs as a bundled Python sidecar.

### 1. Folder layout after install
```
D:\JudgementPro\
├── app\                # frontend (bundled React) + Tauri exe + Python sidecar
│   ├── JudgementPro.exe
│   ├── python\         # embeddable Python 3.11 + wheels
│   ├── backend\        # FastAPI code from /app/backend
│   └── web\            # React production build from /app/frontend/build
├── Library\            # fetched judgements (PDF + text) — populated at runtime
├── Headnotes\          # generated & approved headnotes — populated at runtime
├── Exports\            # final PDF / DOCX files — populated at runtime
├── db\                 # bundled MongoDB data directory
└── config\             # settings.json + gemini_api_key.txt
```

### 2. Build steps (developer machine, Windows 10/11)

```powershell
# One-time toolchain
winget install Microsoft.VisualStudio.2022.BuildTools
winget install Rustlang.Rustup
winget install Python.Python.3.11
winget install Yarn.Yarn
winget install JRSoftware.InnoSetup
cargo install create-tauri-app

# Build frontend
cd frontend
yarn install
yarn build         # outputs to frontend/build

# Prepare Python sidecar
mkdir sidecar
python -m venv sidecar\venv
sidecar\venv\Scripts\pip install -r ..\backend\requirements.txt
copy ..\backend\*.py sidecar\

# Bundle MongoDB (portable)
# Download mongodb-windows-x86_64-*.zip from mongodb.com, extract mongod.exe into
# sidecar\mongo\bin\mongod.exe

# Tauri shell
cargo tauri init
# In src-tauri/tauri.conf.json set:
#   "productName": "JudgementPro"
#   "identifier":  "com.judgementpro.app"
#   "beforeDevCommand": "yarn start"
#   "beforeBuildCommand": "yarn build"
#   "distDir": "../frontend/build"
# In src-tauri/src/main.rs, add sidecar startup logic:
#   - launch mongod.exe with --dbpath D:\JudgementPro\db --port 27017
#   - launch uvicorn server:app --host 127.0.0.1 --port 8001
#   - wait until http://127.0.0.1:8001/api/ returns 200 before opening window

cargo tauri build   # produces MSI + Inno Setup input in src-tauri/target/release/bundle
```

### 3. Inno Setup script (`installer.iss`)

```iss
[Setup]
AppName=Judgement Pro
AppVersion=1.0
DefaultDirName=D:\JudgementPro\app
DefaultGroupName=Judgement Pro
DisableDirPage=yes
OutputDir=dist
OutputBaseFilename=JudgementPro-Setup-1.0
Compression=lzma
SolidCompression=yes

[Dirs]
Name: "D:\JudgementPro\Library"
Name: "D:\JudgementPro\Headnotes"
Name: "D:\JudgementPro\Exports"
Name: "D:\JudgementPro\db"
Name: "D:\JudgementPro\config"

[Files]
Source: "src-tauri\target\release\JudgementPro.exe"; DestDir: "{app}"
Source: "src-tauri\target\release\bundle\python\*"; DestDir: "{app}\python"; Flags: recursesubdirs
Source: "src-tauri\target\release\bundle\backend\*"; DestDir: "{app}\backend"; Flags: recursesubdirs
Source: "frontend\build\*"; DestDir: "{app}\web"; Flags: recursesubdirs
Source: "sidecar\mongo\bin\mongod.exe"; DestDir: "{app}\mongo"

[Icons]
Name: "{group}\Judgement Pro"; Filename: "{app}\JudgementPro.exe"
Name: "{commondesktop}\Judgement Pro"; Filename: "{app}\JudgementPro.exe"

[Run]
Filename: "{app}\JudgementPro.exe"; Description: "Launch Judgement Pro"; Flags: postinstall nowait
```

### 4. Environment variables at runtime

The Tauri shell sets these before launching the Python sidecar:
```
MONGO_URL=mongodb://127.0.0.1:27017
DB_NAME=judgementpro
EMERGENT_LLM_KEY=<optional — from D:\JudgementPro\config\gemini_api_key.txt>
```

### 5. Tesseract OCR

Bundle the Windows Tesseract installer inside `app\ocr\` and set `pytesseract.pytesseract.tesseract_cmd = r"D:\JudgementPro\app\ocr\tesseract.exe"` at Python startup (a one-line patch in `backend/server.py`).

### 6. First-launch flow

1. Splash window shows `Starting local database…`
2. `mongod.exe` starts against `D:\JudgementPro\db`
3. `uvicorn server:app` starts on 127.0.0.1:8001
4. Tauri window loads `http://127.0.0.1:8001/` (which serves the React build)
5. Settings modal prompts for Gemini API key (saved to `D:\JudgementPro\config\gemini_api_key.txt`) — or user keeps the freeware Emergent key baked in

### 7. Alternative: Electron

If you prefer Electron over Tauri, the sidecar / installer approach is identical — replace `cargo tauri build` with `electron-builder --win --config electron-builder.yml`.

---

Everything above is a *packaging wrapper* only. The application logic — search, fetch, 6-pass Gemini pipeline, PDF/DOCX export — is **already complete** in `/app/backend` and `/app/frontend` and runs unchanged inside the desktop shell.
