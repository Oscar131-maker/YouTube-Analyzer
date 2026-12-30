"""YouTube Analyzer — local FastAPI backend.

Run:  uvicorn app.main:app --reload --port 8000   (from backend/)
"""
import json
import threading
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import apify_service, auth, db, downloader, media_store, transcribe
from .config import (APP_CONTACT_EMAIL, CORS_ORIGINS, MEDIA_DIR, PROJECT_DIR,
                     SESSION_TTL_DAYS)
from .logs import log, log_exc

app = FastAPI(title="YouTube Analyzer", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in CORS_ORIGINS.split(",") if o.strip()],
    allow_methods=["*"],
    allow_headers=["*"],
)

db.init_db()

# Any job still marked 'running' at boot died with the previous process
# (redeploys kill threads mid-job) — mark it error so pollJob() never
# spins forever against a corpse row.
db.execute("UPDATE job SET status='error', detail='interrupted by restart' "
           "WHERE status='running'")

# ---- auth gate ----
# When APP_USER + APP_PASSWORD(_HASH) are set, every /api and /media request
# needs the session cookie. /api/auth/* and /api/health stay open so the SPA
# can check state and log in. OPTIONS always passes (CORS preflight).
AUTH_OPEN_PATHS = ("/api/auth/", "/api/health")


@app.middleware("http")
async def auth_gate(request: Request, call_next):
    if not auth.auth_enabled() or request.method == "OPTIONS":
        return await call_next(request)
    p = request.url.path
    if (p.startswith("/api") and not p.startswith(AUTH_OPEN_PATHS)) \
            or p.startswith("/media"):
        if not auth.is_authenticated(request):
            return JSONResponse({"detail": "No autenticado"}, status_code=401)
    return await call_next(request)


class LoginBody(BaseModel):
    username: str
    password: str


@app.get("/api/auth/check")
def auth_check(request: Request):
    return {"required": auth.auth_enabled(),
            "authenticated": auth.is_authenticated(request)}


@app.post("/api/auth/login")
def login(body: LoginBody, request: Request, response: Response):
    if not auth.auth_enabled():
        return {"ok": True}
    ip = request.client.host if request.client else "unknown"
    if auth.login_throttled(ip):
        raise HTTPException(429, "Demasiados intentos, espera unos minutos")
    if not auth.verify_credentials(body.username, body.password):
        auth.record_login_failure(ip)
        # same 401 for wrong user/password — no enumeration
        raise HTTPException(401, "Credenciales incorrectas")
    auth.reset_login_failures(ip)
    secure = (request.headers.get("x-forwarded-proto", request.url.scheme)
              == "https")
    response.set_cookie(
        auth.COOKIE_NAME, auth.issue_token(),
        max_age=SESSION_TTL_DAYS * 86400,
        httponly=True, secure=secure, samesite="lax", path="/")
    return {"ok": True}


@app.post("/api/auth/logout")
def logout(response: Response):
    response.delete_cookie(auth.COOKIE_NAME, path="/")
    return {"ok": True}


# ---- Public pages ----
# Google OAuth brand review requires a homepage that describes the app WITHOUT
# a login wall — /landing is that public page; the gated app stays at /.
APP_STATIC = Path(__file__).parent / "static"


@app.get("/landing", response_class=HTMLResponse, include_in_schema=False)
def landing_page():
    html = (APP_STATIC / "landing.html").read_text(encoding="utf-8")
    contact = (f'<p>Contacto: <a href="mailto:{APP_CONTACT_EMAIL}">'
               f'{APP_CONTACT_EMAIL}</a></p>' if APP_CONTACT_EMAIL else "")
    return HTMLResponse(html.replace("{{CONTACT}}", contact))


@app.get("/privacy", response_class=HTMLResponse, include_in_schema=False)
def privacy_page():
    return HTMLResponse((APP_STATIC / "privacy.html").read_text(encoding="utf-8"))


@app.get("/media/{path:path}")
def serve_media(path: str, request: Request):
    """Serve media: local file if present, otherwise Drive (proxy or redirect)."""
    return media_store.serve_response(path, request.headers.get("range"))

JOBS: dict[str, dict] = {}          # in-memory live status, mirrored to `job` table


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _start_job(kind: str, username: str | None, fn, *args,
               params: dict | None = None) -> str:
    """Run fn(job_id, *args) in a daemon thread, mirroring status to `job` table.

    `params` stores the minimal recovery context (scrape mode, source, language)
    so an interrupted job can be re-harvested via /api/jobs/{id}/recover."""
    job_id = uuid.uuid4().hex[:12]
    JOBS[job_id] = {"id": job_id, "kind": kind, "status": "running",
                    "detail": None, "username": username, "progress": 0.0}
    db.create_job(job_id, kind, username, _now(),
                  json.dumps(params) if params else None)
    log("step", kind, f"Job {job_id} iniciado" + (f" (@{username})" if username else ""), job_id)

    def runner():
        try:
            result = fn(job_id, *args)
            JOBS[job_id].update(status="done", detail=str(result))
            db.finish_job(job_id, "done", str(result), _now())
            log("ok", kind, f"Job {job_id} terminado: {result}", job_id)
        except Exception as exc:  # noqa: BLE001 — surface to UI
            JOBS[job_id].update(status="error", detail=str(exc))
            db.finish_job(job_id, "error", str(exc), _now())
            log_exc(kind, exc, job_id)

    threading.Thread(target=runner, daemon=True).start()
    return job_id


def _set_progress(jid: str, pct: float, detail: str | None = None) -> None:
    """Update a running job's progress/detail (polled by the UI progress bars)."""
    job = JOBS.get(jid)
    if job is None:
        return
    job["progress"] = round(pct, 1)
    if detail is not None:
        job["detail"] = detail


def _media_url(local_path: str | None) -> str | None:
    if not local_path:
        return None
    p = Path(local_path)
    try:
        return "/media/" + p.relative_to(MEDIA_DIR).as_posix()
    except ValueError:
        return None


def _post_to_api(row: dict) -> dict:
    out = dict(row)
    for field in ("hashtags_json", "mentions_json", "latest_comments_json",
                  "description_links_json", "collaborators_json",
                  "subtitles_json"):
        key = field.removesuffix("_json")
        out[key] = json.loads(row.get(field) or "null")
        del out[field]
    assets = db.q("SELECT kind, n_slide, local_path, downloaded FROM media_asset WHERE post_id=?",
                  (row["id"],))
    media: dict[str, object] = {}
    for a in assets:
        media[a["kind"]] = _media_url(a["local_path"]) if a["downloaded"] else None
    out["media"] = media
    out["categories"] = db.q(
        """SELECT c.id, c.name, c.color FROM category c
           JOIN post_category pc ON pc.category_id = c.id
           WHERE pc.post_id = ? ORDER BY c.name""",
        (row["id"],))
    tn = db.qone("SELECT text FROM thumb_note WHERE post_id=?", (row["id"],))
    out["thumb_text"] = (tn or {}).get("text")
    return out


# ---------- Models ----------

class ScrapeRequest(BaseModel):
    url: str
    language: str = "auto"          # 'es' | 'en' | 'auto' — stored per account
    results_limit: int = 30
    only_newer_than: str | None = None
    download_media: bool = True


class CategoryCreate(BaseModel):
    name: str
    color: str | None = None


class PostCategoriesUpdate(BaseModel):
    category_ids: list[int]


class TranscribeRequest(BaseModel):
    language: str | None = None


class NoteRequest(BaseModel):
    kind: str = "general"
    text: str


class LanguagePatch(BaseModel):
    language: str


class SavePostsRequest(BaseModel):
    urls: list[str]
    download_media: bool = True


# ---------- Profiles / history ----------

@app.get("/api/profiles")
def list_profiles():
    profiles = db.q("""
        SELECT p.*, COUNT(po.id) AS stored_posts,
               MAX(po.timestamp) AS newest_post_ts
        FROM profile p LEFT JOIN post po ON po.profile_username = p.username
        WHERE COALESCE(p.stub, 0) = 0
        GROUP BY p.username ORDER BY p.scraped_at DESC""")
    return profiles


@app.get("/api/profiles/{username}")
def get_profile(username: str):
    prof = db.qone("SELECT * FROM profile WHERE username=?", (username,))
    if not prof:
        raise HTTPException(404, "Profile not found")
    prof["jobs"] = db.q(
        "SELECT * FROM job WHERE username=? ORDER BY created_at DESC LIMIT 10", (username,))
    return prof


@app.patch("/api/profiles/{username}/language")
def set_language(username: str, body: LanguagePatch):
    db.execute("UPDATE profile SET language=? WHERE username=?", (body.language, username))
    return {"ok": True}


@app.delete("/api/profiles/{username}")
def delete_profile(username: str):
    """Remove a profile, all its posts, their child rows and media files."""
    prof = db.qone(
        "SELECT username, profile_pic_path FROM profile WHERE username=?",
        (username,))
    if not prof:
        raise HTTPException(404, "Profile not found")
    post_ids = [r["id"] for r in db.q(
        "SELECT id FROM post WHERE profile_username=?", (username,))]
    for pid in post_ids:
        for table in ("media_asset", "transcript", "comment", "note",
                      "post_category", "clip"):
            db.execute(f"DELETE FROM {table} WHERE post_id=?", (pid,))
        media_store.delete_post_files(pid)
    db.execute("DELETE FROM post WHERE profile_username=?", (username,))
    db.execute("DELETE FROM profile WHERE username=?", (username,))
    pic = prof.get("profile_pic_path")
    if pic:
        try:
            Path(pic).unlink(missing_ok=True)
        except OSError:
            pass
    return {"ok": True, "deleted_posts": len(post_ids)}


@app.get("/api/profiles/{username}/posts")
def list_posts(username: str):
    rows = db.q(
        "SELECT * FROM post WHERE profile_username=? ORDER BY timestamp DESC, is_pinned DESC",
        (username,))
    return [_post_to_api(r) for r in rows]


# ---------- Scraping ----------

@app.post("/api/scrape")
def scrape(body: ScrapeRequest):
    channel_url = apify_service.normalize_channel_url(body.url)
    username = apify_service.username_from_url(channel_url)

    log("step", "api", f"POST /api/scrape url={channel_url} lang={body.language} limit={body.results_limit}")

    def work(jid: str):
        _set_progress(jid, 0, "Scrapeando videos en Apify…")
        saved = apify_service.scrape_channel_videos(
            channel_url, body.language, body.results_limit, body.only_newer_than, job_id=jid)
        downloaded = 0
        if body.download_media:
            posts = db.q("SELECT * FROM post WHERE profile_username=? ORDER BY timestamp DESC LIMIT ?",
                         (username, body.results_limit))
            total = len(posts)
            log("info", "download", f"Descargando media de {total} videos…", jid)
            for i, p in enumerate(posts, 1):
                # scrape phase ~0-50%, media phase 50-100%
                _set_progress(jid, 50 + 50 * i / max(total, 1), f"Descargando media {i}/{total}")
                downloader.download_post_media(p, job_id=jid)
                downloaded += 1
        return f"{saved} videos saved, media for {downloaded} videos"

    job_id = _start_job("scrape", username, work, params={
        "mode": "profile", "channel_url": channel_url,
        "language": body.language,
    })
    return {"job_id": job_id, "username": username}


# ---------- Incremental refresh (cost-aware) ----------

# Rolling window for metric freshness — engagement decays, posts older than
# this barely change, so re-scraping them is paying for noise.
REFRESH_WINDOW_DAYS = 30


@app.post("/api/profiles/{username}/refresh")
def refresh_profile(username: str, mode: str = "new",
                    results_limit: int = 500, download_media: bool = True):
    """Incremental scrape of an existing profile.

    mode=new     → only posts newer than the newest stored post (cheapest)
    mode=window  → new posts + metric refresh for the last REFRESH_WINDOW_DAYS
    mode=full    → whole feed (expensive — frontend must confirm)
    """
    prof = db.qone("SELECT * FROM profile WHERE username=?", (username,))
    if not prof:
        raise HTTPException(404, "Profile not found")
    if mode not in ("new", "window", "full"):
        raise HTTPException(400, f"mode must be new|window|full, got {mode!r}")

    newest = db.qone(
        "SELECT MAX(timestamp) AS ts FROM post WHERE profile_username=?",
        (username,))
    newest_ts = (newest or {}).get("ts")
    window_cut = (datetime.now(timezone.utc) - timedelta(days=REFRESH_WINDOW_DAYS)).date().isoformat()

    cutoff: str | None = None
    if mode == "new":
        # min(newest stored, window) — covers both new posts and stale metrics
        cutoff = min(newest_ts[:10], window_cut) if newest_ts else window_cut
    elif mode == "window":
        cutoff = window_cut
    # mode == 'full' → no cutoff

    log("step", "api",
        f"Refresh @{username} mode={mode} cutoff={cutoff} limit={results_limit}")

    def work(jid: str):
        _set_progress(jid, 0, "Scrapeando videos en Apify…")
        saved = apify_service.scrape_channel_videos(
            prof["url"] or f"https://www.youtube.com/@{username}",
            prof.get("language") or "auto",
            results_limit, cutoff, job_id=jid)
        downloaded = 0
        if download_media:
            # Only videos lacking any downloaded asset — no re-downloads
            missing = db.q(
                """SELECT p.* FROM post p
                   WHERE p.profile_username=? AND NOT EXISTS (
                       SELECT 1 FROM media_asset m
                       WHERE m.post_id=p.id AND m.downloaded=1)""",
                (username,))
            total = len(missing)
            log("info", "download", f"{total} videos sin media descargada…", jid)
            for i, p in enumerate(missing, 1):
                _set_progress(jid, 50 + 50 * i / max(total, 1), f"Descargando media {i}/{total}")
                downloader.download_post_media(p, job_id=jid)
                downloaded += 1
        return f"{saved} videos upserted, media for {downloaded} videos"

    job_id = _start_job("scrape", username, work, params={
        "mode": "profile",
        "channel_url": prof["url"] or f"https://www.youtube.com/@{username}",
        "language": prof.get("language") or "auto",
    })
    return {"job_id": job_id, "username": username, "cutoff": cutoff}


@app.post("/api/profiles/{username}/refresh-top")
def refresh_top_posts(username: str, limit: int = 20):
    """Refresh metrics of the top-N posts by likes via direct post URLs (B3).

    One result per URL — refreshes scattered all-time best posts without
    paying for a full feed scroll.
    """
    prof = db.qone("SELECT * FROM profile WHERE username=?", (username,))
    if not prof:
        raise HTTPException(404, "Profile not found")
    posts = db.q(
        "SELECT id, url FROM post WHERE profile_username=? AND url IS NOT NULL "
        "ORDER BY likes_count DESC LIMIT ?",
        (username, min(limit, 100)))
    if not posts:
        raise HTTPException(400, "No posts with URLs for this profile")
    urls = [p["url"] for p in posts]

    def work(jid: str):
        saved = apify_service.scrape_videos_by_urls(urls, username, job_id=jid)
        return f"{saved}/{len(urls)} top videos refreshed"

    job_id = _start_job("scrape", username, work,
                        params={"mode": "urls", "source": "profile"})
    return {"job_id": job_id, "username": username, "urls": len(urls)}


@app.post("/api/posts/{post_id}/refresh")
def refresh_post(post_id: str):
    """Refresh metrics of a single post via its direct URL (~1 result)."""
    post = db.qone("SELECT * FROM post WHERE id=?", (post_id,))
    if not post or not post.get("url"):
        raise HTTPException(404, "Post not found or missing URL")

    def work(jid: str):
        saved = apify_service.scrape_videos_by_urls(
            [post["url"]], post["profile_username"], job_id=jid)
        return ("metrics refreshed" if saved
                else "video returned no data (deleted or private?)")

    return {"job_id": _start_job("scrape", post["profile_username"], work,
                                 params={"mode": "urls", "source": "profile"})}


# ---------- Saved posts (loose URLs, no profile scrape) ----------

@app.post("/api/posts/save")
def save_posts(body: SavePostsRequest):
    """Scrape + store a list of arbitrary YouTube video/short/live URLs.

    Each URL costs one actor result. Owner channels are auto-created as
    hidden stubs to satisfy the video FK.
    """
    urls = [u.strip() for u in body.urls if u.strip()
            and apify_service.is_youtube_video_url(u.strip())]
    if not urls:
        raise HTTPException(400, "No valid YouTube video URLs provided")
    log("step", "api", f"POST /api/posts/save — {len(urls)} urls")

    def work(jid: str):
        _set_progress(jid, 0, f"Scrapeando {len(urls)} URLs…")
        saved = apify_service.scrape_videos_by_urls(
            urls, "manual", job_id=jid, source="manual")
        downloaded = 0
        if body.download_media:
            missing = db.q(
                """SELECT p.* FROM post p
                   WHERE p.source='manual' AND NOT EXISTS (
                       SELECT 1 FROM media_asset m
                       WHERE m.post_id=p.id AND m.downloaded=1)""")
            total = len(missing)
            for i, p in enumerate(missing, 1):
                _set_progress(jid, 50 + 50 * i / max(total, 1), f"Descargando media {i}/{total}")
                downloader.download_post_media(p, job_id=jid)
                downloaded += 1
        return f"{saved}/{len(urls)} videos saved, media for {downloaded}"

    job_id = _start_job("scrape", None, work,
                        params={"mode": "urls", "source": "manual"})
    return {"job_id": job_id}


@app.get("/api/saved-posts")
def list_saved_posts():
    rows = db.q(
        "SELECT * FROM post WHERE source='manual' ORDER BY scraped_at DESC")
    return [_post_to_api(r) for r in rows]


@app.post("/api/saved-posts/refresh")
def refresh_saved_posts():
    """Re-scrape every manually saved post URL (1 result each)."""
    rows = db.q("SELECT url FROM post WHERE source='manual' AND url IS NOT NULL")
    if not rows:
        raise HTTPException(400, "No saved videos")
    urls = [r["url"] for r in rows]

    def work(jid: str):
        _set_progress(jid, 0, f"Re-scrapeando {len(urls)} URLs…")
        saved = apify_service.scrape_videos_by_urls(
            urls, "manual", job_id=jid, source="manual")
        return f"{saved}/{len(urls)} saved videos refreshed"

    job_id = _start_job("scrape", None, work,
                        params={"mode": "urls", "source": "manual"})
    return {"job_id": job_id, "urls": len(urls)}


@app.delete("/api/posts/{post_id}")
def delete_post(post_id: str):
    """Remove a post and its children rows + media files."""
    post = db.qone("SELECT * FROM post WHERE id=?", (post_id,))
    if not post:
        raise HTTPException(404, "Post not found")
    for table in ("media_asset", "transcript", "comment", "note",
                  "post_category", "clip"):
        db.execute(f"DELETE FROM {table} WHERE post_id=?", (post_id,))
    db.execute("DELETE FROM post WHERE id=?", (post_id,))
    media_store.delete_post_files(post_id)
    return {"ok": True}


@app.post("/api/posts/{post_id}/comments")
def fetch_comments(post_id: str, limit: int = 100):
    post = db.qone("SELECT * FROM post WHERE id=?", (post_id,))
    if not post or not post.get("url"):
        raise HTTPException(404, "Post not found or missing URL")

    def work(jid: str):
        items = apify_service.scrape_video_comments(
            post["url"], limit, job_id=jid, post_id=post_id)
        for c in items:
            db.execute(
                """INSERT OR REPLACE INTO comment
                   (id, post_id, text, owner_username, likes_count, timestamp, raw_json)
                   VALUES (?,?,?,?,?,?,?)""",
                (c.get("id"), post_id, c.get("text"), c.get("ownerUsername"),
                 c.get("likesCount"), c.get("timestamp"),
                 json.dumps(c.get("raw") or c)),
            )
        return f"{len(items)} comments"

    return {"job_id": _start_job("comments", post["profile_username"], work)}


@app.get("/api/jobs/{job_id}")
def job_status(job_id: str):
    if job_id in JOBS:
        return JOBS[job_id]
    row = db.qone(
        "SELECT id, kind, status, detail, username, run_id, dataset_id, params"
        " FROM job WHERE id=?", (job_id,))
    if not row:
        raise HTTPException(404, "Job not found")
    return row


@app.get("/api/jobs")
def recent_jobs():
    return db.q("SELECT * FROM job ORDER BY created_at DESC LIMIT 20")


RECOVERABLE_KINDS = {"scrape"}


@app.post("/api/jobs/{job_id}/recover")
def recover_job(job_id: str):
    """Re-harvest the Apify dataset of an interrupted scrape job.

    The actor run already finished (and was paid for) in the Apify cloud;
    recovery only re-reads its dataset — no new run, no new cost — then
    downloads any missing media like a normal scrape."""
    row = db.qone(
        "SELECT id, kind, status, username, run_id, dataset_id, params"
        " FROM job WHERE id=?", (job_id,))
    if not row:
        raise HTTPException(404, "Job not found")
    if row["status"] == "running":
        raise HTTPException(409, "Job still running — nothing to recover")
    if row["kind"] not in RECOVERABLE_KINDS:
        raise HTTPException(400, f"Job kind '{row['kind']}' is not recoverable")
    if not row.get("dataset_id"):
        raise HTTPException(
            400, "Job has no Apify dataset recorded — nothing to recover")
    params = json.loads(row.get("params") or "{}")
    mode = params.get("mode", "profile")
    if mode == "profile" and not row.get("username"):
        raise HTTPException(400, "Job has no username — cannot rebuild channel")

    def work(jid: str):
        _set_progress(jid, 0, "Recuperando dataset de Apify…")
        if mode == "urls":
            ids = apify_service.recover_url_videos(
                row["dataset_id"], username=row.get("username"),
                source=params.get("source") or "manual",
                run_id=row.get("run_id"), job_id=jid)
        else:
            ids = apify_service.recover_channel_videos(
                row["dataset_id"], row["username"],
                language=params.get("language") or "auto",
                run_id=row.get("run_id"), job_id=jid)
        posts: list[dict] = []
        if ids:
            marks = ",".join("?" for _ in ids)
            posts = db.q(
                f"""SELECT p.* FROM post p WHERE p.id IN ({marks})
                    AND NOT EXISTS (SELECT 1 FROM media_asset m
                                    WHERE m.post_id=p.id AND m.downloaded=1)""",
                tuple(ids))
        total = len(posts)
        for i, p in enumerate(posts, 1):
            _set_progress(jid, 50 + 50 * i / max(total, 1),
                          f"Descargando media {i}/{total}")
            downloader.download_post_media(p, job_id=jid)
        return f"{len(ids)} videos recuperados, media para {total}"

    new_id = _start_job("recover", row.get("username"), work)
    log("step", "scrape", f"Job {job_id} → recuperación {new_id}", new_id)
    return {"job_id": new_id, "recovered_from": job_id}


# ---------- Logs ----------

@app.get("/api/logs")
def get_logs(after_id: int = 0, limit: int = 300):
    """Incremental log feed: returns rows with id > after_id (for polling)."""
    return db.q(
        "SELECT * FROM log WHERE id > ? ORDER BY id ASC LIMIT ?", (after_id, limit))


@app.delete("/api/logs")
def clear_logs():
    db.execute("DELETE FROM log")
    return {"ok": True}


# ---------- Categories ----------

_CAT_PALETTE = [
    "#e1306c", "#6366f1", "#22c55e", "#f59e0b", "#06b6d4",
    "#a855f7", "#ef4444", "#84cc16", "#f97316", "#14b8a6",
]


@app.get("/api/categories")
def list_categories():
    return db.q(
        """SELECT c.*, (SELECT COUNT(*) FROM post_category pc
                       WHERE pc.category_id = c.id) AS post_count
           FROM category c ORDER BY c.name""")


@app.post("/api/categories")
def create_category(body: CategoryCreate):
    name = body.name.strip()
    if not name:
        raise HTTPException(400, "Category name required")
    existing = db.qone("SELECT * FROM category WHERE name=?", (name,))
    if existing:
        return existing
    count = db.qone("SELECT COUNT(*) AS n FROM category")["n"]
    color = body.color or _CAT_PALETTE[count % len(_CAT_PALETTE)]
    cat_id = db.execute(
        "INSERT INTO category (name, color, created_at) VALUES (?,?,?)",
        (name, color, _now()))
    return db.qone("SELECT * FROM category WHERE id=?", (cat_id,))


@app.delete("/api/categories/{cat_id}")
def delete_category(cat_id: int):
    db.execute("DELETE FROM post_category WHERE category_id=?", (cat_id,))
    db.execute("DELETE FROM category WHERE id=?", (cat_id,))
    return {"ok": True}


@app.put("/api/posts/{post_id}/categories")
def set_post_categories(post_id: str, body: PostCategoriesUpdate):
    if not db.qone("SELECT id FROM post WHERE id=?", (post_id,)):
        raise HTTPException(404, "Post not found")
    db.execute("DELETE FROM post_category WHERE post_id=?", (post_id,))
    for cid in body.category_ids:
        if db.qone("SELECT id FROM category WHERE id=?", (cid,)):
            db.execute(
                "INSERT OR IGNORE INTO post_category (post_id, category_id) VALUES (?,?)",
                (post_id, cid))
    return _post_to_api(db.qone("SELECT * FROM post WHERE id=?", (post_id,)))


# ---------- Clips (video cuts) ----------

@app.post("/api/posts/{post_id}/clips")
def detect_post_clips(post_id: str):
    post = db.qone("SELECT * FROM post WHERE id=?", (post_id,))
    if not post:
        raise HTTPException(404, "Post not found")
    if post.get("type") not in ("Video", "Short", "Stream"):
        raise HTTPException(400, "Only video posts have clips")

    def work(jid: str):
        video = db.qone(
            "SELECT local_path FROM media_asset WHERE post_id=? AND kind='video' AND downloaded=1",
            (post_id,))
        # media_store.exists covers Drive-backed media (local file evicted
        # after upload); plain Path().exists() would false-negative there.
        if not video or not video["local_path"] \
                or not media_store.exists(video["local_path"]):
            raise RuntimeError("No hay video descargado — pulsa 'Descargar media' primero")
        clips = downloader.detect_clips(
            post_id, video["local_path"],
            duration_hint=post.get("video_duration"), job_id=jid,
            on_progress=lambda p: JOBS[jid].update(
                progress=round(p, 1),
                detail=f"Analizando video… {round(p)}%"))
        return f"{len(clips)} clips"

    return {"job_id": _start_job("clips", post["profile_username"], work)}


@app.get("/api/posts/{post_id}/clips")
def list_post_clips(post_id: str):
    rows = db.q("SELECT * FROM clip WHERE post_id=? ORDER BY n", (post_id,))
    for c in rows:
        c["thumb_url"] = _media_url(c.pop("thumb_path"))
    return rows


# ---------- Post detail ----------

@app.get("/api/costs")
def list_costs(
    from_: str | None = Query(None, alias="from"),
    to: str | None = None,
    provider: str | None = None,
    scope: str = "all",
    limit: int = 500,
):
    """API spend log for the Logs view: raw rows + aggregated totals."""
    where = ["1=1"]
    params: list = []
    if from_:
        where.append("c.created_at >= ?")
        params.append(from_)
    if to:
        where.append("c.created_at <= ?")
        params.append(to)
    if provider in ("apify", "openai"):
        where.append("c.provider = ?")
        params.append(provider)
    if scope == "saved":
        where.append("(p.source = 'manual' OR c.operation = 'saved-posts-refresh')")
    elif scope == "accounts":
        where.append(
            "NOT (p.source = 'manual' OR c.operation = 'saved-posts-refresh')")
    rows = db.q(
        f"""SELECT c.*, p.source AS post_source, p.profile_username AS post_profile,
                    p.url AS post_url, p.short_code
             FROM api_cost c LEFT JOIN post p ON p.id = c.post_id
             WHERE {' AND '.join(where)}
             ORDER BY c.created_at DESC LIMIT ?""",
        (*params, min(limit, 2000)),
    )

    total = sum(r["cost_usd"] or 0 for r in rows)
    by_provider: dict[str, float] = {}
    by_profile: dict[str, dict] = {}
    by_post: dict[str, dict] = {}
    for r in rows:
        cost = r["cost_usd"] or 0.0
        by_provider[r["provider"]] = by_provider.get(r["provider"], 0.0) + cost
        uname = r["profile_username"] or r["post_profile"]
        if uname:
            agg = by_profile.setdefault(uname, {"cost": 0.0, "runs": 0})
            agg["cost"] += cost
            agg["runs"] += 1
        if r["post_id"]:
            agg = by_post.setdefault(
                r["post_id"],
                {"post_id": r["post_id"], "short_code": r["short_code"],
                 "url": r["post_url"], "cost": 0.0, "runs": 0})
            agg["cost"] += cost
            agg["runs"] += 1

    return {
        "rows": rows,
        "summary": {
            "total_usd": round(total, 6),
            "count": len(rows),
            "by_provider": {k: round(v, 6) for k, v in by_provider.items()},
        },
        "by_profile": sorted(
            ({"username": u, "cost_usd": round(a["cost"], 6), "runs": a["runs"]}
             for u, a in by_profile.items()),
            key=lambda x: -x["cost_usd"]),
        "by_post": sorted(
            ({**a, "cost_usd": round(a["cost"], 6)} for a in by_post.values()),
            key=lambda x: -x["cost_usd"]),
    }


@app.get("/api/posts/{post_id}")
def get_post(post_id: str):
    row = db.qone("SELECT * FROM post WHERE id=?", (post_id,))
    if not row:
        raise HTTPException(404, "Post not found")
    out = _post_to_api(row)
    tr = db.qone("SELECT * FROM transcript WHERE post_id=?", (post_id,))
    if tr:
        tr["segments"] = json.loads(tr.get("segments_json") or "[]")
        tr.pop("segments_json", None)
    out["transcript"] = tr
    audio = db.qone(
        "SELECT local_path FROM media_asset WHERE post_id=? AND kind='audio' AND downloaded=1",
        (post_id,))
    out["audio_url"] = _media_url(audio["local_path"]) if audio else None
    out["comments"] = db.q(
        "SELECT * FROM comment WHERE post_id=? ORDER BY likes_count DESC", (post_id,))
    out["notes"] = db.q("SELECT * FROM note WHERE post_id=? ORDER BY created_at DESC", (post_id,))
    clips = db.q("SELECT * FROM clip WHERE post_id=? ORDER BY n", (post_id,))
    for c in clips:
        c["thumb_url"] = _media_url(c.pop("thumb_path"))
    out["clips"] = clips
    return out


@app.post("/api/posts/{post_id}/download")
def download_media(post_id: str):
    post = db.qone("SELECT * FROM post WHERE id=?", (post_id,))
    if not post:
        raise HTTPException(404, "Post not found")

    def work(jid: str, p=post):
        summary = downloader.download_post_media(p, job_id=jid)
        ok = summary.get("downloaded") or []
        failed = summary.get("failed") or []
        if not failed:
            return f"Media descargada: {', '.join(ok) or 'nada nuevo'}"
        parts = []
        if ok:
            parts.append(f"descargado: {', '.join(ok)}")
        parts.append(f"falló: {', '.join(failed)}")
        msg = " · ".join(parts)
        if "video" in failed:
            msg += (" — YouTube bloqueó la descarga del video incluso usando "
                    "las cookies de tu navegador. En local: abre YouTube en "
                    "Firefox/Chrome, inicia sesión y reintenta (las cookies se "
                    "extraen solas). En Railway: configura YTDLP_COOKIES_B64.")
        return msg

    return {"job_id": _start_job("download", post["profile_username"], work)}


@app.post("/api/posts/{post_id}/transcribe")
def transcribe_post(post_id: str, body: TranscribeRequest):
    post = db.qone("SELECT * FROM post WHERE id=?", (post_id,))
    if not post:
        raise HTTPException(404, "Post not found")
    if post.get("type") not in ("Video", "Short", "Stream"):
        raise HTTPException(400, "Only video posts can be transcribed")

    lang = body.language
    if not lang:
        prof = db.qone("SELECT language FROM profile WHERE username=?",
                       (post["profile_username"],))
        lang = (prof or {}).get("language", "auto")

    def _save_transcript(result: dict) -> None:
        db.execute(
            """INSERT INTO transcript (post_id, text, segments_json, engine, language, status, updated_at)
               VALUES (?,?,?,?,?, 'done', ?)
               ON CONFLICT(post_id) DO UPDATE SET
                   text=excluded.text, segments_json=excluded.segments_json,
                   engine=excluded.engine,
                   language=excluded.language, status='done',
                   error=NULL, updated_at=excluded.updated_at""",
            (post_id, result["text"], json.dumps(result["segments"]),
             result["engine"], result["language"], _now()),
        )

    def work(jid: str):
        # Free path first: captions already scraped by the actor — no media
        # download, no OpenAI cost.
        subs = json.loads(post.get("subtitles_json") or "null")
        yt = transcribe.best_subtitle_tracks(subs, lang)
        if yt:
            _set_progress(jid, 90, "Usando subtítulos de YouTube (gratis)…")
            _save_transcript(yt)
            log("ok", "transcribe",
                f"Subtítulos YouTube ({yt['language']}): {len(yt['text'])} caracteres", jid)
            return f"{len(yt['text'])} chars from youtube-subtitles"

        video = db.qone(
            "SELECT local_path FROM media_asset WHERE post_id=? AND kind='video' AND downloaded=1",
            (post_id,))
        audio = db.qone(
            "SELECT local_path FROM media_asset WHERE post_id=? AND kind='audio' AND downloaded=1",
            (post_id,))
        if not video and not audio:
            raise RuntimeError("No media downloaded — click 'Download media' first")

        # Prefer extracted mp3 (small); fall back to raw files under the 25 MB API limit
        source: str | None = None
        if video:
            extracted = downloader.ensure_audio(post_id, video["local_path"], job_id=jid)
            if extracted:
                log("info", "transcribe", "Audio extraído del video con ffmpeg", jid)
                source = extracted
        if not source:
            for cand in ((audio or {}).get("local_path"), (video or {}).get("local_path")):
                local = media_store.ensure_local(cand) if cand else None
                if local and Path(local).stat().st_size <= 25 * 1024 * 1024:
                    source = local
                    break
        if not source:
            raise RuntimeError("No audio/video under 25 MB available — install ffmpeg for extraction")

        log("step", "transcribe", f"Transcribiendo {Path(source).name} (lang={lang})…", jid)
        result = transcribe.transcribe_file(
            source, lang, post_id=post_id, job_id=jid,
            duration_hint=post.get("video_duration"))
        _save_transcript(result)
        log("ok", "transcribe", f"Transcripción: {len(result['text'])} caracteres", jid)
        return f"{len(result['text'])} chars transcribed"

    return {"job_id": _start_job("transcribe", post["profile_username"], work)}


@app.post("/api/posts/{post_id}/extract-audio")
def extract_audio(post_id: str):
    """Extract the audio track (mp3) from a downloaded video via ffmpeg."""
    post = db.qone("SELECT * FROM post WHERE id=?", (post_id,))
    if not post:
        raise HTTPException(404, "Post not found")

    def work(jid: str):
        video = db.qone(
            "SELECT local_path FROM media_asset WHERE post_id=? AND kind='video' AND downloaded=1",
            (post_id,))
        if not video:
            raise RuntimeError("No video downloaded — click 'Descargar media' first")
        path = downloader.ensure_audio(post_id, video["local_path"], job_id=jid)
        if not path:
            raise RuntimeError("ffmpeg no está instalado o falló la extracción")
        return path

    return {"job_id": _start_job("download", post["profile_username"], work)}


# ---------- Miniatura (thumbnail notes + whiteboard) ----------

class ThumbTextRequest(BaseModel):
    text: str


@app.put("/api/posts/{post_id}/thumb-text")
def save_thumb_text(post_id: str, body: ThumbTextRequest):
    post = db.qone("SELECT id FROM post WHERE id=?", (post_id,))
    if not post:
        raise HTTPException(404, "Post not found")
    text = body.text.strip()
    if text:
        db.execute(
            """INSERT INTO thumb_note (post_id, text, updated_at) VALUES (?,?,?)
               ON CONFLICT(post_id) DO UPDATE SET
                   text=excluded.text, updated_at=excluded.updated_at""",
            (post_id, text, _now()),
        )
    else:
        db.execute("DELETE FROM thumb_note WHERE post_id=?", (post_id,))
    return {"ok": True, "text": text or None}


@app.put("/api/posts/{post_id}/thumb-board")
async def save_thumb_board(post_id: str, request: Request):
    """Store the whiteboard PNG (raw image bytes in the request body)."""
    post = db.qone("SELECT id FROM post WHERE id=?", (post_id,))
    if not post:
        raise HTTPException(404, "Post not found")
    data = await request.body()
    if not data or len(data) < 100:
        raise HTTPException(400, "Empty or invalid image payload")
    if len(data) > 8 * 1024 * 1024:
        raise HTTPException(413, "Image too large")
    d = MEDIA_DIR / post_id
    d.mkdir(parents=True, exist_ok=True)
    dest = d / "thumb_board.png"
    dest.write_bytes(data)
    media_store.commit(dest)
    db.execute(
        """INSERT INTO media_asset (post_id, kind, n_slide, source_url, local_path, downloaded)
           VALUES (?,?,?,?,?,?)
           ON CONFLICT(post_id, kind, n_slide) DO UPDATE SET
               source_url=excluded.source_url, local_path=excluded.local_path,
               downloaded=excluded.downloaded""",
        (post_id, "thumb_board", 0, "user-drawing", str(dest), 1),
    )
    return {"ok": True, "url": _media_url(str(dest))}


@app.delete("/api/posts/{post_id}/thumb-board")
def delete_thumb_board(post_id: str):
    row = db.qone(
        "SELECT local_path FROM media_asset WHERE post_id=? AND kind='thumb_board'",
        (post_id,))
    if row and row["local_path"]:
        try:
            Path(row["local_path"]).unlink(missing_ok=True)
        except OSError:
            pass
    db.execute(
        "DELETE FROM media_asset WHERE post_id=? AND kind='thumb_board'", (post_id,))
    return {"ok": True}


# ---------- Notes ----------

@app.post("/api/posts/{post_id}/notes")
def add_note(post_id: str, body: NoteRequest):
    nid = db.execute(
        "INSERT INTO note (post_id, kind, text, created_at) VALUES (?,?,?,?)",
        (post_id, body.kind, body.text, _now()))
    return {"id": nid}


@app.delete("/api/notes/{note_id}")
def delete_note(note_id: int):
    db.execute("DELETE FROM note WHERE id=?", (note_id,))
    return {"ok": True}


@app.get("/api/profiles/{username}/notes")
def profile_notes(username: str):
    """All notes of a profile joined with the post they belong to."""
    return db.q(
        """SELECT n.id, n.post_id, n.kind, n.text, n.created_at,
                  p.type AS post_type, p.timestamp AS post_timestamp,
                  p.short_code, p.url AS post_url
           FROM note n JOIN post p ON p.id = n.post_id
           WHERE p.profile_username=?
           ORDER BY p.timestamp DESC, n.created_at DESC""",
        (username,))


# ---------- Media file serving for uploaded files ----------

@app.get("/api/media-file")
def media_file(path: str):
    local = media_store.ensure_local(path)
    if not local:
        raise HTTPException(404)
    p = Path(local)
    if MEDIA_DIR not in p.resolve().parents:
        raise HTTPException(404)
    return FileResponse(p)


@app.get("/api/health")
def health():
    return {"ok": True, "media_backend": media_store.MEDIA_BACKEND,
            "remote": media_store.remote_enabled()}


# ---------- SPA serving (production deploy) ----------

FRONTEND_DIST = PROJECT_DIR / "frontend" / "dist"
if FRONTEND_DIST.is_dir():
    # Mounted last so /api/* and /media/* routes take precedence.
    # html=True serves index.html for the root path.
    app.mount("/", StaticFiles(directory=FRONTEND_DIST, html=True), name="spa")
