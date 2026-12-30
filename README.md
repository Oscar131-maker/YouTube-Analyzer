# YouTube Analyzer

## Comandos rápidos (PowerShell)

```powershell
# --- ARRANCAR (dos terminales) ---
# Terminal 1 — backend (http://localhost:8000)
cd "C:\Storage\DEV\Personal DEVs\YouTube Analyzer\backend"
.\.venv\Scripts\Activate.ps1
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload

# Terminal 2 — frontend (http://localhost:5173)
cd "C:\Storage\DEV\Personal DEVs\YouTube Analyzer\frontend"
npm run dev
```

```powershell
# --- REINICIAR ---
# Backend: IMPORTANTE — hay que matar TODOS los procesos uvicorn, no solo el del puerto.
# Matar solo el worker deja vivo el "reloader" padre, que respawnea un worker viejo
# y terminas con DOS servidores sirviendo código distinto.
Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'uvicorn app\.main:app' -or $_.CommandLine -match 'multiprocessing-fork' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
cd "C:\Storage\DEV\Personal DEVs\YouTube Analyzer\backend"; .\.venv\Scripts\Activate.ps1
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload

# Frontend
Get-NetTCPConnection -LocalPort 5173 -State Listen |
  Select-Object -Expand OwningProcess -Unique | ForEach-Object { Stop-Process -Id $_ -Force }
cd "C:\Storage\DEV\Personal DEVs\YouTube Analyzer\frontend"; npm run dev
```

```powershell
# --- INSTALACIÓN (solo la primera vez) ---
cd "C:\Storage\DEV\Personal DEVs\YouTube Analyzer\backend"
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt

cd "C:\Storage\DEV\Personal DEVs\YouTube Analyzer\frontend"
npm install
```

Notas: con `--reload`, uvicorn se recarga solo al editar código Python — **no hace falta reiniciar** tras cambios en `backend/`. Solo reinicia al cambiar `.env` (las API keys se leen al arrancar). Vite también recarga el frontend en caliente.

---

Herramienta local para analizar canales de YouTube: scrapea videos/Shorts/streams vía Apify, descarga su media con yt-dlp, separa ontológicamente cada elemento (video, audio, transcripción, título, descripción, comentarios, métricas) y permite anotar observaciones por video.

## Stack

- **Backend**: FastAPI + SQLite (`backend/`) — puerto 8000
- **Frontend**: React + Vite + Tailwind (`frontend/`) — puerto 5173
- **Scraping**: `streamers/youtube-scraper` + `streamers/youtube-comments-scraper` (Apify)
- **Descarga de video**: `yt-dlp` (máx `YTDL_MAX_HEIGHT`, 720p por defecto)
- **Transcripción**: OpenAI `whisper-1` (timestamps por segmento)
- **Media**: guardada en `data/media/`

## Setup

```powershell
# 1) Backend
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
cp .env.example .env   # rellena APIFY_API_TOKEN y OPENAI_API_KEY
uvicorn app.main:app --port 8000 --reload

# 2) Frontend (otra terminal)
cd frontend
npm install
npm run dev
```

O usa `start-backend.ps1` y `start-frontend.ps1`.

Abre http://localhost:5173

## Opcional

- **ffmpeg** en el PATH: extrae audio mp3 del video antes de transcribir (más barato/fiable para videos grandes). Sin ffmpeg se envía el `.mp4` directo a OpenAI (máx 25 MB).
- **Node.js o Deno** en el PATH: yt-dlp lo usa para resolver los desafíos JS de YouTube; sin runtime JS las descargas de video fallan con HTTP 403.

## Flujo

1. Pega URL del canal o @handle + idioma + nº de videos → el actor devuelve los videos del canal.
2. Cada canal queda en el historial (sidebar) para revisitarlo.
3. Abre un video → modal con pestañas: Media · Clips · Audio · Transcripción · Descripción · Comentarios · Métricas · Notas.
4. Notas "funciona / no funciona" por video.

## Costos aproximados

| Acción | Costo |
|---|---|
| Scrapear 30 videos | ~$0.08 |
| Transcribir video 10 min | ~$0.06 |
| Descarga yt-dlp | $0 |

## Deploy en Railway (media en Google Drive)

En producción la media NO va al disco de Railway (efímero): se sube a
Google Drive vía API y `/media/{path}` la sirve en streaming (o redirect).
La DB SQLite sí necesita persistencia → Railway Volume.

**1) Credenciales OAuth (una vez, local):**

```powershell
cd backend
.\.venv\Scripts\python.exe tools\gdrive_setup.py
```

Requiere un proyecto en Google Cloud con Drive API habilitada + OAuth client
tipo "Desktop app". El script abre el consentimiento y **imprime las 5
variables** para Railway.

**2) Railway:**

- New project → Deploy from GitHub (usa el `Dockerfile` de la raíz).
- Añade un **Volume** montado en `/app/data` → env `DATA_DIR=/app/data`.
- Variables:

```
MEDIA_BACKEND=drive
MEDIA_DIR=/tmp/media          # staging efímero; se borra tras subir a Drive
GDRIVE_CLIENT_ID=...
GDRIVE_CLIENT_SECRET=...
GDRIVE_REFRESH_TOKEN=...
GDRIVE_FOLDER_ID=...          # carpeta destino (el script la imprime)
APIFY_API_TOKEN=...
OPENAI_API_KEY=...
```

- Opcional: `GDRIVE_PUBLIC_SERVE=1` → los archivos quedan "cualquiera con
  enlace: lectura" y `/media` hace **redirect** a Google (cero egreso del
  servidor, ideal para el plan Hobby). Sin esta flag, la media se proxyea
  por el backend (privada, consume egreso de Railway al ver archivos).
- `CORS_ORIGINS` no hace falta — el mismo servicio sirve el frontend.

**Cómo funciona `MEDIA_BACKEND=drive`:** cada archivo se escribe en staging,
se sube a Drive (carpeta `<GDRIVE_FOLDER_ID>/<post_id>/`) y se borra el
local. La tabla `remote_file` mapea `rel_path → file_id`. Los procesos que
necesitan archivo real (ffmpeg/clips, Whisper) lo materializan desde
Drive con `ensure_local()` — el disco efímero actúa de caché de lectura.

**Drive for desktop en dev:** si ya usas `MEDIA_DIR=G:\...`, en local
sigue igual (`MEDIA_BACKEND=local`).

## Login (seguridad de producción)

Con la app pública en Railway, activa el gate de login — un solo usuario,
credenciales por env var, sin base de datos de usuarios:

```powershell
cd backend
.\.venv\Scripts\python.exe tools\make_password.py   # genera el hash
```

Variables en Railway:

```
APP_USER=tu-usuario
APP_PASSWORD_HASH=pbkdf2$600000$<salt>$<hash>   # lo imprime el script
AUTH_SECRET=<hex aleatorio>                   # opcional; deriva del hash
```

Capas que aplica cuando está activo:

- **PBKDF2-HMAC-SHA256, 600k iteraciones** — el password nunca viaja ni se
  guarda en claro; solo el hash vive en env vars.
- **Sesión firmada HMAC-SHA256** en cookie `HttpOnly + Secure + SameSite=Lax`
  (7 días, stateless — nada que hackear en servidor).
- **Rate-limit anti fuerza bruta**: 10 intentos fallidos por IP en 5 min → 429.
- **Middleware que protege `/api/*` y `/media/*`** — sin cookie válida, todo
  es 401 (el SPA, el favicon y `/api/health` siguen públicos).
- `401` genérico en credenciales malas → no revela si el usuario existe.
- La media proxied también queda tras login; `GDRIVE_PUBLIC_SERVE=1` sigue
  dependiendo del link de Drive (el redirect URL no está protegido — úsalo
  solo si la media no es sensible).

En local sin `APP_USER` configurado el gate se desactiva solo — el dev
sigue funcionando sin login.
