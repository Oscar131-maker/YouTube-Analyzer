"""Media storage abstraction.

Two backends selected via MEDIA_BACKEND:

- local: files live under MEDIA_DIR (dev, or a Drive-for-desktop path — the
  local mount syncs to the cloud on its own).
- drive: files are written under MEDIA_DIR as a staging area, uploaded to
  Google Drive via the REST API (OAuth refresh token), then removed locally
  so ephemeral-disk hosts (Railway) never retain media. A `remote_file` row
  maps each relative path to its Drive file id; /media serves files by
  streaming them from Drive (private) or redirecting (GDRIVE_PUBLIC_SERVE).

Consumers that need a real local file (ffmpeg, Whisper, OCR) call
ensure_local(), which materializes a Drive file back into MEDIA_DIR on demand.
"""
import json
import mimetypes
import time
from pathlib import Path

import requests

from . import db
from .config import (
    GDRIVE_CLIENT_ID, GDRIVE_FOLDER_ID, GDRIVE_PUBLIC_SERVE,
    GDRIVE_REFRESH_TOKEN, GDRIVE_CLIENT_SECRET, MEDIA_BACKEND, MEDIA_DIR,
)
from .logs import log

_API = "https://www.googleapis.com/drive/v3/files"
_UPLOAD = "https://www.googleapis.com/upload/drive/v3/files"
_TOKEN_URL = "https://oauth2.googleapis.com/token"

_token_cache = {"value": "", "exp": 0.0}
_folder_cache: dict[str, str] = {}   # rel dir path -> drive folder id


def remote_enabled() -> bool:
    return MEDIA_BACKEND == "drive" and bool(
        GDRIVE_CLIENT_ID and GDRIVE_CLIENT_SECRET and GDRIVE_REFRESH_TOKEN)


def rel_of(path: str | Path) -> str:
    """Absolute path under MEDIA_DIR -> posix relative path (remote key)."""
    return Path(path).resolve().relative_to(MEDIA_DIR).as_posix()


def _access_token() -> str:
    if _token_cache["value"] and time.time() < _token_cache["exp"] - 60:
        return _token_cache["value"]
    r = requests.post(_TOKEN_URL, data={
        "client_id": GDRIVE_CLIENT_ID,
        "client_secret": GDRIVE_CLIENT_SECRET,
        "refresh_token": GDRIVE_REFRESH_TOKEN,
        "grant_type": "refresh_token",
    }, timeout=30)
    r.raise_for_status()
    j = r.json()
    _token_cache["value"] = j["access_token"]
    _token_cache["exp"] = time.time() + int(j.get("expires_in", 3600))
    return _token_cache["value"]


def _headers() -> dict:
    return {"Authorization": f"Bearer {_access_token()}"}


def _ensure_folder(name: str, parent_id: str) -> str:
    q = (
        f"name='{name.replace(chr(39), chr(92)+chr(39))}' and "
        f"'{parent_id}' in parents and "
        "mimeType='application/vnd.google-apps.folder' and trashed=false"
    )
    r = requests.get(_API, headers=_headers(),
                     params={"q": q, "fields": "files(id)", "spaces": "drive"},
                     timeout=30)
    r.raise_for_status()
    files = r.json().get("files", [])
    if files:
        return files[0]["id"]
    r = requests.post(_API, headers={**_headers(), "Content-Type": "application/json"},
                      json={"name": name, "mimeType": "application/vnd.google-apps.folder",
                            "parents": [parent_id]},
                      params={"fields": "id"}, timeout=30)
    r.raise_for_status()
    return r.json()["id"]


def _parent_folder(rel_dir: str) -> str:
    """Ensure (and cache) the Drive folder chain for a relative dir path."""
    if not rel_dir:
        return GDRIVE_FOLDER_ID or "root"
    if rel_dir in _folder_cache:
        return _folder_cache[rel_dir]
    parent = GDRIVE_FOLDER_ID or "root"
    acc = []
    for part in rel_dir.split("/"):
        acc.append(part)
        key = "/".join(acc)
        parent = _folder_cache.get(key) or _ensure_folder(part, parent)
        _folder_cache[key] = parent
    return parent


def commit(local_path: str | Path) -> None:
    """Push a staged file to Drive and drop the local copy. No-op on local."""
    p = Path(local_path)
    if MEDIA_BACKEND != "drive" or not p.exists() or not p.is_file():
        return
    if not remote_enabled():
        log("warn", "media", f"{p.name}: MEDIA_BACKEND=drive sin credenciales — queda local")
        return
    rel = rel_of(p)
    parent = _parent_folder(rel.rsplit("/", 1)[0] if "/" in rel else "")
    mime = mimetypes.guess_type(p.name)[0] or "application/octet-stream"
    meta = json.dumps({"name": p.name, "parents": [parent]})
    with open(p, "rb") as fh:
        r = requests.post(
            _UPLOAD, headers=_headers(), params={"uploadType": "multipart"},
            files={"metadata": (None, meta, "application/json"),
                   "file": (p.name, fh, mime)},
            timeout=180)
    r.raise_for_status()
    file_id = r.json()["id"]
    public = 0
    if GDRIVE_PUBLIC_SERVE:
        # Permission failures used to be swallowed — the redirect in
        # serve_response then dumped an HTML login page into <img> tags
        # (black thumbnails). Track the outcome; private files fall back
        # to the authenticated proxy.
        try:
            pr = requests.post(f"{_API}/{file_id}/permissions", headers=_headers(),
                               json={"role": "reader", "type": "anyone"}, timeout=30)
            public = 1 if pr.status_code in (200, 204) else 0
            if not public:
                log("warn", "media",
                    f"{rel}: anyone/reader HTTP {pr.status_code} — servirá por proxy")
        except requests.RequestException as e:
            log("warn", "media", f"{rel}: anyone/reader falló ({e}) — servirá por proxy")
    db.execute(
        "INSERT OR REPLACE INTO remote_file (rel_path, file_id, size, public, uploaded_at) "
        "VALUES (?,?,?,?,datetime('now'))",
        (rel, file_id, p.stat().st_size, public))
    p.unlink()  # ephemeral staging — free the disk
    log("info", "media", f"{rel} -> Drive ({file_id})", None)


def remote_id(rel: str) -> str | None:
    row = db.qone("SELECT file_id FROM remote_file WHERE rel_path=?", (rel,))
    return row["file_id"] if row else None


def _ensure_public(rel: str, fid: str) -> bool:
    """Grant 'anyone with link: reader' on demand and remember the result.

    Covers remote_file rows uploaded before the `public` flag existed, or
    whose permission POST failed at upload time."""
    try:
        r = requests.post(f"{_API}/{fid}/permissions", headers=_headers(),
                          json={"role": "reader", "type": "anyone"}, timeout=30)
        ok = r.status_code in (200, 204)
        code: object = r.status_code
    except requests.RequestException as e:
        ok, code = False, e
    if ok:
        db.execute("UPDATE remote_file SET public=1 WHERE rel_path=?", (rel,))
    else:
        log("warn", "media",
            f"{rel}: anyone/reader falló ({code}) — servirá por proxy")
    return ok


def exists(local_path: str | Path) -> bool:
    """True if the file is available locally OR in Drive."""
    p = Path(local_path)
    if p.exists():
        return True
    if MEDIA_BACKEND != "drive":
        return False
    try:
        return remote_id(rel_of(p)) is not None
    except ValueError:
        return False  # path outside MEDIA_DIR


def ensure_local(local_path: str | Path) -> str | None:
    """Materialize a media file as a real local path.

    Returns the path if it exists locally or could be fetched from Drive
    (cached under MEDIA_DIR — ephemeral disk acts as a read cache)."""
    p = Path(local_path)
    if p.exists():
        return str(p)
    if MEDIA_BACKEND != "drive" or not remote_enabled():
        return None
    try:
        rel = rel_of(p)
    except ValueError:
        return None
    fid = remote_id(rel)
    if not fid:
        return None
    r = requests.get(f"{_API}/{fid}", headers=_headers(),
                     params={"alt": "media"}, stream=True, timeout=120)
    if r.status_code != 200:
        log("warn", "media", f"Drive {rel}: HTTP {r.status_code} al descargar")
        return None
    p.parent.mkdir(parents=True, exist_ok=True)
    # .part + rename: an interrupted download must not leave a corrupt file
    # that later reads (ffmpeg, serving) treat as valid cache.
    tmp = p.with_suffix(p.suffix + ".part")
    try:
        with open(tmp, "wb") as f:
            for chunk in r.iter_content(1024 * 256):
                f.write(chunk)
    except Exception:
        tmp.unlink(missing_ok=True)
        log("warn", "media", f"Drive {rel}: descarga interrumpida")
        return None
    tmp.replace(p)
    return str(p)


def delete_post_files(post_id: str) -> None:
    """Remove every file for a post — local dir + remote Drive copies."""
    import shutil
    shutil.rmtree(MEDIA_DIR / post_id, ignore_errors=True)
    if MEDIA_BACKEND != "drive":
        return
    rows = db.q("SELECT rel_path, file_id FROM remote_file WHERE rel_path LIKE ?",
                (f"{post_id}/%",))
    for row in rows:
        try:
            requests.delete(f"{_API}/{row['file_id']}", headers=_headers(), timeout=30)
        except requests.RequestException:
            pass
        db.execute("DELETE FROM remote_file WHERE rel_path=?", (row["rel_path"],))


def serve_response(rel: str, range_header: str | None = None):
    """FastAPI response for GET /media/{rel}: local file, Drive proxy/redirect."""
    from fastapi import HTTPException
    from fastapi.responses import FileResponse, RedirectResponse, StreamingResponse

    local = (MEDIA_DIR / rel).resolve()
    # path traversal guard
    if MEDIA_DIR not in (local.parents or ()) and local != MEDIA_DIR:
        raise HTTPException(404)
    if local.is_file():
        return FileResponse(local)

    row = db.qone("SELECT file_id, public FROM remote_file WHERE rel_path=?", (rel,))
    if not row:
        raise HTTPException(404)
    fid = row["file_id"]
    public = bool(row.get("public"))
    if GDRIVE_PUBLIC_SERVE and not public:
        public = _ensure_public(rel, fid)   # self-heal rows lacking the grant
    # Images redirect to the lh3 CDN (serves inline bytes — <img>-safe).
    # Video/audio must NOT redirect: drive.google.com/uc?export=download
    # serves an HTML "can't scan this file" interstitial + Content-Disposition
    # attachment, which leaves <video> stuck at 0:00. The authenticated proxy
    # below streams real bytes and honors Range for seeking.
    if (GDRIVE_PUBLIC_SERVE and public
            and (mimetypes.guess_type(rel)[0] or "").startswith("image/")):
        return RedirectResponse(f"https://lh3.googleusercontent.com/d/{fid}")
    try:
        headers = dict(_headers())
    except requests.RequestException as e:
        # e.g. refresh token expired/revoked — surface in the Logs tab
        log("warn", "media", f"{rel}: token de Drive falló ({e})")
        raise HTTPException(502)
    if range_header:
        headers["Range"] = range_header
    r = requests.get(f"{_API}/{fid}", headers=headers,
                     params={"alt": "media"}, stream=True, timeout=60)
    if r.status_code not in (200, 206):
        log("warn", "media", f"{rel}: Drive GET HTTP {r.status_code}")
        raise HTTPException(404)
    out_headers = {
        k: v for k, v in r.headers.items()
        if k.lower() in ("content-length", "content-range", "accept-ranges")}
    mime = r.headers.get("content-type") or \
        mimetypes.guess_type(rel)[0] or "application/octet-stream"
    return StreamingResponse(
        r.iter_content(1024 * 128), status_code=r.status_code,
        headers=out_headers, media_type=mime)
