"""Media downloader: YouTube thumbnails via HTTP, video/audio via yt-dlp."""
import re
import shutil
import subprocess
from pathlib import Path

import requests

from . import db, media_store
from .config import (MEDIA_DIR, YTDL_MAX_HEIGHT, YTDLP_COOKIES_BROWSER,
                     resolve_ytdlp_cookies)
from .logs import log

_HEADERS = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) YouTubeAnalyzer/1.0"}
_TIMEOUT = 60


def _ext_from_url(url: str, default: str) -> str:
    m = re.search(r"\.([a-zA-Z0-9]{2,5})(?:\?|$)", url)
    return m.group(1).lower() if m else default


def _post_dir(post_id: str) -> Path:
    d = MEDIA_DIR / post_id
    d.mkdir(parents=True, exist_ok=True)
    return d


def _download(url: str, dest: Path) -> bool:
    if dest.exists() and dest.stat().st_size > 0:
        return True
    try:
        with requests.get(url, headers=_HEADERS, timeout=_TIMEOUT, stream=True) as r:
            if r.status_code != 200:
                return False
            with open(dest, "wb") as f:
                for chunk in r.iter_content(1024 * 256):
                    f.write(chunk)
        return True
    except requests.RequestException:
        return False


def _register_asset(post_id: str, kind: str, n_slide: int | None,
                    source_url: str, local_path: str, downloaded: bool) -> None:
    db.execute(
        """INSERT INTO media_asset (post_id, kind, n_slide, source_url, local_path, downloaded)
           VALUES (?,?,?,?,?,?)
           ON CONFLICT(post_id, kind, n_slide) DO UPDATE SET
               source_url=excluded.source_url, local_path=excluded.local_path,
               downloaded=excluded.downloaded""",
        (post_id, kind, n_slide, source_url, local_path, 1 if downloaded else 0),
    )


# Errors where retrying with another client or cookies is pointless —
# the video is simply gone. Anything else (bot checks, 403, missing
# formats, SABR-only responses, PO token complaints) triggers the retry
# chain: YouTube's requirements change constantly and a broad gate
# silently skips exactly the failures the fallbacks exist for.
_PERMANENT_FAILURE_HINTS = ("private video", "video unavailable",
                            "has been removed", "terminated",
                            "copyright", "not available in your country")

# Player clients that don't require a PO token today (see yt-dlp wiki
# "PO Token Guide"). web_embedded only serves embeddable videos;
# web_safari yields HLS formats exempt from the GVS token; android_vr
# covers most of the rest but rejects account cookies entirely.
_FALLBACK_CLIENTS = ("web_embedded", "web_safari", "android_vr")


def _ytdlp_extract(yt_dlp, opts: dict, url: str, dest_base: Path) -> Path | None:
    """Single yt-dlp download attempt; raises on failure."""
    with yt_dlp.YoutubeDL(opts) as ydl:
        info = ydl.extract_info(url, download=True)
        if not info:
            return None
        real = Path(ydl.prepare_filename(info))
        if real.exists():
            return real
        # merged output may differ from prepare_filename — find the file
        for cand in dest_base.parent.glob(dest_base.name + ".*"):
            if cand.suffix.lower() in (".mp4", ".mkv", ".webm", ".mov"):
                return cand
    return None


def _ytdlp_video(url: str, dest_base: Path, job_id: str | None = None) -> Path | None:
    """Download the best ≤YTDL_MAX_HEIGHT mp4 rendition of a YouTube video
    with yt-dlp. Returns the file path or None when unavailable/failed.

    If the anonymous attempt is blocked by YouTube's bot check, retries
    automatically in order: (1) the web_embedded player client, which is
    usually exempt and needs no cookies at all; (2) cookies extracted from
    an installed browser (YTDLP_COOKIES_BROWSER) — zero manual setup.
    """
    try:
        import yt_dlp
    except ImportError:
        log("warn", "download", "yt-dlp no instalado — video no descargado", job_id)
        return None
    opts = {
        "format": (f"bv*[ext=mp4][height<={YTDL_MAX_HEIGHT}]+ba[ext=m4a]/"
                   f"b[ext=mp4][height<={YTDL_MAX_HEIGHT}]/"
                   f"bv*[height<={YTDL_MAX_HEIGHT}]+ba/b[height<={YTDL_MAX_HEIGHT}]/b"),
        "outtmpl": str(dest_base) + ".%(ext)s",
        "merge_output_format": "mp4",
        "quiet": True,
        "no_warnings": True,
        "noprogress": True,
        # YouTube requires solving JS challenges; without a JS runtime the
        # stream URLs come back unsigned → HTTP 403. Prefer node (already
        # installed for the frontend toolchain), fall back to deno.
        "js_runtimes": {"node": {}, "deno": {}},
        # Some videos also need the external challenge-solver script —
        # allow yt-dlp to fetch it from its official yt-dlp-ejs repo.
        "remote_components": {"ejs:github"},
    }
    cookies = resolve_ytdlp_cookies()
    if cookies:
        # Needed on datacenter IPs (Railway): without a browser session
        # YouTube answers "Sign in to confirm you're not a bot".
        opts["cookiefile"] = cookies

    try:
        return _ytdlp_extract(yt_dlp, opts, url, dest_base)
    except Exception as e:  # noqa: BLE001
        first_err = str(e)
        log("warn", "download", f"yt-dlp falló para {url}: {first_err}", job_id)

    # Retry unless the video is genuinely gone — everything else (bot
    # checks, 403s, missing formats, SABR-only responses) is exactly what
    # the fallback chain exists for.
    if any(h in first_err.lower() for h in _PERMANENT_FAILURE_HINTS):
        return None

    # Player clients that skip the PO-token requirement today (see the
    # comment at _FALLBACK_CLIENTS). No browser, no session, no manual
    # setup — works the same on local and Railway.
    for client in _FALLBACK_CLIENTS:
        retry = dict(opts)
        retry["extractor_args"] = {"youtube": {"player_client": [client]}}
        if client == "android_vr":
            # Account cookies are not supported on this client — sending
            # them can itself trigger the bot check.
            retry.pop("cookiefile", None)
        log("step", "download",
            f"Reintentando como cliente '{client}'…", job_id)
        try:
            result = _ytdlp_extract(yt_dlp, retry, url, dest_base)
            log("ok", "download",
                f"Descarga conseguida como cliente '{client}'", job_id)
            return result
        except Exception as e:  # noqa: BLE001
            log("warn", "download",
                f"Fallo tambien como cliente '{client}': {e}", job_id)

    # Last resort: cookies extracted from the local browser. Never when a
    # cookiefile is already configured (yt-dlp rejects cookiefile +
    # cookiesfrombrowser together) — and pointless on browser-less hosts.
    browsers = [b.strip() for b in YTDLP_COOKIES_BROWSER.split(",") if b.strip()]
    if cookies or not browsers:
        return None
    for browser in browsers:
        retry = dict(opts)
        retry["cookiesfrombrowser"] = (browser,)
        log("step", "download",
            f"Reintentando con cookies del navegador '{browser}'…", job_id)
        try:
            result = _ytdlp_extract(yt_dlp, retry, url, dest_base)
            log("ok", "download",
                f"Descarga conseguida con cookies de '{browser}'", job_id)
            return result
        except Exception as e:  # noqa: BLE001
            log("warn", "download",
                f"Falló también con cookies de '{browser}': {e}", job_id)
    return None


def download_post_media(post: dict, job_id: str | None = None) -> dict:
    """Download all media for a video record (row dict from `post` table).

    Thumbnail comes from the plain HTTP CDN URL; the video itself is fetched
    with yt-dlp (YouTube has no direct mp4 URL). Returns a summary dict.
    """
    post_id = post["id"]
    d = _post_dir(post_id)
    summary = {"downloaded": [], "failed": []}

    def grab(kind: str, url: str | None, n_slide: int | None, default_ext: str):
        if not url:
            return
        dest = d / f"{kind}{'_' + str(n_slide) if n_slide is not None else ''}.{_ext_from_url(url, default_ext)}"
        # skip if already stored remotely (local copy was evicted after upload)
        ok = _download(url, dest) if not media_store.exists(dest) else True
        if ok:
            media_store.commit(dest)
        _register_asset(post_id, kind, n_slide, url, str(dest), ok)
        tag = f"{kind}{':' + str(n_slide) if n_slide is not None else ''}"
        (summary["downloaded"] if ok else summary["failed"]).append(tag)
        if not ok:
            log("warn", "download", f"{post_id}: falló descarga {tag}", job_id)
        return dest if ok else None

    # Thumbnail / cover image
    grab("image", post.get("display_url"), None, "jpg")

    # Full video via yt-dlp (every YouTube item is a video)
    video_url = post.get("url")
    if video_url:
        existing = db.qone(
            "SELECT local_path FROM media_asset WHERE post_id=? AND kind='video' AND downloaded=1",
            (post_id,))
        if existing and existing["local_path"] and media_store.exists(existing["local_path"]):
            summary["downloaded"].append("video")
        else:
            log("step", "download", f"{post_id}: descargando video con yt-dlp…", job_id)
            dest = _ytdlp_video(video_url, d / "video", job_id)
            if dest:
                media_store.commit(dest)
                _register_asset(post_id, "video", None, f"yt-dlp:{video_url}",
                                str(dest), True)
                summary["downloaded"].append("video")
            else:
                _register_asset(post_id, "video", None, f"yt-dlp:{video_url}",
                                str(d / "video.mp4"), False)
                summary["failed"].append("video")

    log("info", "download",
        f"{post_id}: {len(summary['downloaded'])} ok, {len(summary['failed'])} fallos", job_id)
    return summary


def ensure_audio(post_id: str, video_path: str, job_id: str | None = None) -> str | None:
    """Return a playable local audio path for a post.

    Uses an existing downloaded audio asset if present; otherwise extracts
    the track from the video with ffmpeg and registers it as `audio` asset.
    """
    existing = db.qone(
        "SELECT local_path FROM media_asset WHERE post_id=? AND kind='audio' AND downloaded=1",
        (post_id,))
    if existing and existing["local_path"]:
        # Local hit returns instantly; remote hit downloads it back from
        # Drive — cheaper than re-extracting with ffmpeg.
        local_audio = media_store.ensure_local(existing["local_path"])
        if local_audio:
            return local_audio
    local_video = media_store.ensure_local(video_path)
    if not local_video:
        log("warn", "download", f"{post_id}: video no disponible local ni remoto", job_id)
        return None
    path = extract_audio_from_video(local_video, post_id)
    if path:
        _register_asset(post_id, "audio", None, "ffmpeg-extract", path, True)
        log("ok", "download", f"{post_id}: audio extraído -> {Path(path).name}", job_id)
    else:
        log("warn", "download", f"{post_id}: ffmpeg no disponible para extraer audio", job_id)
    return path


def extract_audio_from_video(video_path: str, post_id: str) -> str | None:
    """Extract audio track with ffmpeg -> mp3. Returns path or None."""
    dest = _post_dir(post_id) / "audio_extracted.mp3"
    if media_store.exists(dest):
        return media_store.ensure_local(dest)
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        return None
    try:
        subprocess.run(
            [ffmpeg, "-y", "-i", video_path, "-vn", "-acodec", "libmp3lame", "-q:a", "4", str(dest)],
            check=True, capture_output=True, timeout=300,
        )
        _register_asset(post_id, "audio", None, f"extracted:{video_path}", str(dest), True)
        media_store.commit(dest)
        return str(dest)
    except (subprocess.SubprocessError, OSError):
        return None


def video_duration(path: str) -> float | None:
    """Probe media duration (s) with ffprobe; None if unavailable."""
    ffprobe = shutil.which("ffprobe")
    if not ffprobe:
        return None
    try:
        out = subprocess.run(
            [ffprobe, "-v", "error", "-show_entries", "format=duration",
             "-of", "csv=p=0", path],
            check=True, capture_output=True, text=True, timeout=60,
        )
        return float(out.stdout.strip())
    except (subprocess.SubprocessError, OSError, ValueError):
        return None


def detect_clips(post_id: str, video_path: str,
                 duration_hint: float | None = None,
                 scene_threshold: float = 0.28,
                 min_len: float = 0.6,
                 job_id: str | None = None,
                 on_progress=None) -> list[dict]:
    """Detect scene cuts in a video with ffmpeg and persist clip rows + thumbs.

    Returns list of {"n","start_s","end_s","thumb_path"}.
    Requires ffmpeg; raises RuntimeError otherwise.
    on_progress(pct: float) is called with 0..100 while running.
    """
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("ffmpeg no está instalado — no se pueden detectar cortes")

    video_path = media_store.ensure_local(video_path)
    if not video_path:
        raise RuntimeError("Video no disponible (ni local ni en Drive)")

    duration = video_duration(video_path) or duration_hint or 0.0
    if duration <= 0:
        raise RuntimeError("No se pudo determinar la duración del video")
    log("step", "clips", f"{post_id}: detectando cortes (scene>{scene_threshold})…", job_id)

    # Scene-detect pass with machine progress on stderr (detection = 0..80%)
    proc = subprocess.Popen(
        [ffmpeg, "-hide_banner", "-nostats", "-progress", "pipe:2",
         "-i", video_path,
         "-vf", f"select='gt(scene,{scene_threshold})',showinfo",
         "-an", "-f", "null", "-"],
        stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
        text=True, errors="replace",
    )
    cuts: set[float] = set()
    tail: list[str] = []
    assert proc.stderr is not None
    for line in proc.stderr:
        line = line.strip()
        m = re.search(r"out_time_(?:us|ms)=(\d+)", line)
        if m and duration > 0:
            if on_progress:
                # out_time_ms is actually microseconds in ffmpeg's progress report
                on_progress(min(80.0, (int(m.group(1)) / 1e6 / duration) * 80.0))
            continue
        for t in re.findall(r"pts_time:([\d.]+)", line):
            cuts.add(float(t))
        if line and not line.startswith(("progress=", "frame=", "fps=")):
            tail.append(line)
            if len(tail) > 8:
                tail.pop(0)
    proc.wait()
    if proc.returncode != 0:
        raise RuntimeError(
            f"ffmpeg falló al analizar el video (code {proc.returncode}): "
            + " | ".join(tail[-3:]))
    cuts = sorted(cuts)

    bounds = [0.0] + [t for t in cuts if 0.05 < t < duration - 0.05]
    if duration > 0:
        bounds.append(duration)

    # Merge cuts that would produce clips shorter than min_len
    spans: list[list[float]] = []
    for i in range(len(bounds) - 1):
        s, e = bounds[i], bounds[i + 1]
        if spans and e - s < min_len:
            spans[-1][1] = e
        else:
            spans.append([s, e])
    if not spans:
        spans = [[0.0, duration]]

    d = _post_dir(post_id)
    clips: list[dict] = []
    db.execute("DELETE FROM clip WHERE post_id=?", (post_id,))
    total = len(spans)
    for n, (s, e) in enumerate(spans, start=1):
        if on_progress:
            on_progress(80.0 + (n - 1) / total * 20.0)  # thumbnails = 80..100%
        thumb = d / f"clip_{n}.jpg"
        try:
            subprocess.run(
                [ffmpeg, "-y", "-ss", f"{s + min(0.05, (e - s) / 2):.3f}",
                 "-i", video_path, "-frames:v", "1", "-q:v", "4", str(thumb)],
                check=True, capture_output=True, timeout=120,
            )
            thumb_path = str(thumb) if thumb.exists() else None
            if thumb_path:
                media_store.commit(thumb)
        except (subprocess.SubprocessError, OSError):
            thumb_path = None
        db.execute(
            "INSERT OR REPLACE INTO clip (post_id, n, start_s, end_s, thumb_path) VALUES (?,?,?,?,?)",
            (post_id, n, s, e, thumb_path),
        )
        clips.append({"n": n, "start_s": s, "end_s": e, "thumb_path": thumb_path})

    if on_progress:
        on_progress(100.0)
    log("ok", "clips", f"{post_id}: {len(clips)} cortes detectados", job_id)
    return clips
