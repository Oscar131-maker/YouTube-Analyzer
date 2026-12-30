import os
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent          # backend/
PROJECT_DIR = BASE_DIR.parent                               # project root

load_dotenv(BASE_DIR / ".env")

APIFY_API_TOKEN = os.getenv("APIFY_API_TOKEN", "")
OPENAI_API_KEY = os.getenv("OPENAI_API_KEY", "")
# whisper-1 supports per-segment timestamps (needed for transcript seek).
# gpt-4o-mini-transcribe is cheaper (~$0.003/min) but returns no timestamps.
TRANSCRIBE_MODEL = os.getenv("TRANSCRIBE_MODEL", "whisper-1")

# Comma-separated origins for the frontend (same-origin deploys don't need it).
CORS_ORIGINS = os.getenv(
    "CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173")

# Fallback $/compute-unit for Apify runs that don't report usageTotalUsd.
# PAYG is ~$0.30–0.40/CU depending on plan; override in .env if needed.
APIFY_CU_PRICE_USD = float(os.getenv("APIFY_CU_PRICE_USD", "0.40"))

# Max resolution for videos downloaded with yt-dlp (keeps files small).
YTDL_MAX_HEIGHT = int(os.getenv("YTDL_MAX_HEIGHT", "720"))

# yt-dlp cookies for datacenter-IP deploys (Railway): YouTube answers
# "Sign in to confirm you're not a bot" to cloud IPs unless the request
# carries cookies from a real browser session. Two ways to provide them:
#   YTDLP_COOKIES      — path to a Netscape cookies.txt inside the container
#   YTDLP_COOKIES_B64  — base64 of that file (easier as a Railway env var);
#                        it is decoded once into DATA_DIR/cookies.txt
YTDLP_COOKIES = os.getenv("YTDLP_COOKIES", "")

# Automatic fallback for LOCAL use: when the anonymous download hits
# YouTube's bot check, yt-dlp retries extracting cookies straight from an
# installed browser — no manual export or base64 needed. Comma-separated,
# tried in order; empty disables the fallback. Note: on recent Chrome/Edge
# versions cookie decryption can fail (app-bound encryption) — Firefox is
# the most reliable source, so it is tried first.
YTDLP_COOKIES_BROWSER = os.getenv(
    "YTDLP_COOKIES_BROWSER", "firefox,chrome,edge")


def resolve_ytdlp_cookies() -> str | None:
    """Path to a cookies.txt for yt-dlp, or None. Decodes YTDLP_COOKIES_B64
    into DATA_DIR, re-decoding when the variable changes (a stale file on
    a persistent volume must not survive an env var update)."""
    if YTDLP_COOKIES:
        return YTDLP_COOKIES
    b64 = os.getenv("YTDLP_COOKIES_B64", "").strip().strip('"').strip("'")
    if not b64:
        return None
    import base64
    import hashlib
    dest = DATA_DIR / "cookies.txt"
    marker = DATA_DIR / "cookies.sha256"
    digest = hashlib.sha256(b64.encode()).hexdigest()
    try:
        up_to_date = (dest.exists() and marker.exists()
                      and marker.read_text().strip() == digest)
        if not up_to_date:
            dest.write_bytes(base64.b64decode(b64))
            marker.write_text(digest)
        return str(dest)
    except Exception:
        return None

DATA_DIR = Path(os.getenv("DATA_DIR", PROJECT_DIR / "data")).resolve()
# Media store is independent from DATA_DIR: point MEDIA_DIR at a synced
# folder (e.g. Google Drive for desktop) to keep videos/slides in the cloud
# while the SQLite DB stays on local disk — sqlite files must NOT live on a
# syncing drive (sync conflicts corrupt them).
MEDIA_DIR = Path(os.getenv("MEDIA_DIR", str(DATA_DIR / "media"))).resolve()
DB_PATH = DATA_DIR / "analyzer.db"

try:
    MEDIA_DIR.mkdir(parents=True, exist_ok=True)
except OSError:
    # Media root unreachable (e.g. Drive not mounted) — don't crash the app;
    # downloads will fail loudly per-request and /media serving handles it.
    pass

# Media backend: 'local' keeps files under MEDIA_DIR (dev / Drive-for-desktop);
# 'drive' stages files under MEDIA_DIR, uploads them to Google Drive via the
# REST API, then deletes the local copy — for ephemeral-disk hosts (Railway).
MEDIA_BACKEND = os.getenv("MEDIA_BACKEND", "local")

# Google Drive backend config (OAuth installed-app flow with refresh token).
GDRIVE_CLIENT_ID = os.getenv("GDRIVE_CLIENT_ID", "")
GDRIVE_CLIENT_SECRET = os.getenv("GDRIVE_CLIENT_SECRET", "")
GDRIVE_REFRESH_TOKEN = os.getenv("GDRIVE_REFRESH_TOKEN", "")
GDRIVE_FOLDER_ID = os.getenv("GDRIVE_FOLDER_ID", "")  # target folder in My Drive
# If "1", uploaded files get "anyone with link: reader" and /media redirects
# straight to googleusercontent — zero backend bandwidth. Default keeps files
# private and proxies through /media (uses server egress).
GDRIVE_PUBLIC_SERVE = os.getenv("GDRIVE_PUBLIC_SERVE", "") == "1"

# ---- Login (optional; unset = open access, for local dev) ----
# Set APP_USER + APP_PASSWORD_HASH to enable the login gate. Generate the
# hash once with:  .venv\Scripts\python.exe tools\make_password.py
# APP_PASSWORD (plaintext) also works but the hash is preferred.
APP_USER = os.getenv("APP_USER", "")
APP_PASSWORD_HASH = os.getenv("APP_PASSWORD_HASH", "")
APP_PASSWORD = os.getenv("APP_PASSWORD", "")
# Secret used to sign session cookies. Defaults to a value derived from the
# password hash — set it explicitly to invalidate sessions on rotation.
AUTH_SECRET = os.getenv("AUTH_SECRET", "")
SESSION_TTL_DAYS = int(os.getenv("SESSION_TTL_DAYS", "7"))

# Contact email shown on the public /landing page (Google OAuth review
# requires a way to reach the app owner). Empty hides the contact line.
APP_CONTACT_EMAIL = os.getenv("APP_CONTACT_EMAIL", "")
