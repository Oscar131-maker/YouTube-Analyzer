"""Apify integration: run streamers/youtube-scraper for a channel URL.

startUrls with a channel URL returns the channel's videos (regular videos,
shorts and/or streams depending on the maxResults* limits) sorted by
sortVideosBy. Comments come from streamers/youtube-comments-scraper.

apify-client v3: actor.call() returns a `Run` pydantic object, not a dict.
"""
import json
import re
from datetime import datetime, timezone

from apify_client import ApifyClient

from . import db
from .config import APIFY_API_TOKEN, APIFY_CU_PRICE_USD
from .logs import log

ACTOR_ID = "streamers/youtube-scraper"
COMMENTS_ACTOR_ID = "streamers/youtube-comments-scraper"


class ApifyError(Exception):
    pass


def normalize_channel_url(raw: str) -> str:
    """Accept a @handle, channel URL or bare handle and return a channel URL."""
    raw = raw.strip().rstrip("/")
    if raw.startswith("http"):
        return raw
    if raw.startswith("@"):
        return f"https://www.youtube.com/{raw}"
    # bare handle or channel name → try @handle form
    slug = re.sub(r"[^A-Za-z0-9._-]", "", raw)
    return f"https://www.youtube.com/@{slug}"


def username_from_url(url: str) -> str:
    """Channel slug used as the profile key: @handle, /channel/UC.. id, /c/x, /user/x."""
    m = re.search(r"youtube\.com/@([A-Za-z0-9._-]+)", url)
    if m:
        return m.group(1)
    m = re.search(r"youtube\.com/(?:channel|c|user)/([A-Za-z0-9._-]+)", url)
    if m:
        return m.group(1)
    return url.rstrip("/").split("/")[-1]


def video_id_from_url(url: str) -> str | None:
    """Extract the video id from any YouTube watch/shorts/youtu.be/live URL."""
    m = re.search(r"(?:watch\?v=|shorts/|live/|youtu\.be/)([A-Za-z0-9_-]{6,15})", url)
    return m.group(1) if m else None


def is_youtube_video_url(url: str) -> bool:
    return video_id_from_url(url) is not None


def _run_usage(run) -> dict:
    """Extract usage + billed USD from an apify-client Run (pydantic or dict)."""
    if isinstance(run, dict):
        usage = dict(run.get("usage") or {})
        usd = run.get("usageTotalUsd") or usage.get("USAGE_TOTAL_USD")
        run_id = run.get("id")
    else:
        usage = dict(getattr(run, "usage", None) or {})
        usd = (getattr(run, "usage_total_usd", None)
               or getattr(run, "usageTotalUsd", None)
               or usage.get("USAGE_TOTAL_USD"))
        run_id = getattr(run, "id", None)
    return {"usage": usage, "usd": usd, "run_id": run_id}


def _record_run_cost(run, operation: str, *,
                     actor_id: str = ACTOR_ID,
                     profile_username: str | None = None,
                     post_id: str | None = None,
                     job_id: str | None = None,
                     items: int | None = None) -> None:
    """Persist the real/estimated USD cost of a finished actor run.

    Never raises: cost logging must not break a scrape.
    """
    try:
        info = _run_usage(run)
        usage, usd = info["usage"], info["usd"]
        cu = usage.get("ACTOR_COMPUTE_UNITS")
        estimated = 0
        if usd is None:
            estimated = 1
            usd = float(cu) * APIFY_CU_PRICE_USD if cu is not None else None
        db.record_cost(
            "apify", actor_id, operation,
            profile_username=profile_username, post_id=post_id, job_id=job_id,
            units=float(cu) if cu is not None else None,
            unit_kind="compute_units", items=items,
            cost_usd=float(usd) if usd is not None else None,
            estimated=estimated,
            detail=json.dumps({"run_id": info["run_id"], "usage": usage}),
            created_at=datetime.now(timezone.utc).isoformat(),
        )
        if usd is not None:
            tag = "est." if estimated else ""
            log("info", "scrape", f"Coste run: ${usd:.4f} {tag}"
                + (f" ({cu:.4f} CU)" if cu is not None else ""), job_id)
    except Exception:  # noqa: BLE001
        pass


def _dataset_items(client: ApifyClient, run, job_id: str | None = None) -> list[dict]:
    """Iterate all items of the run's default dataset (Run object or dict)."""
    dataset_id = getattr(run, "default_dataset_id", None) or (
        run.get("defaultDatasetId") if isinstance(run, dict) else None
    )
    if not dataset_id:
        raise ApifyError("Actor run returned no default dataset id")
    log("info", "scrape", f"Leyendo dataset {dataset_id}…", job_id)
    return list(client.dataset(dataset_id).iterate_items())


def _run_ids(run) -> tuple[str | None, str | None]:
    """(run_id, default_dataset_id) from a Run object or dict."""
    if isinstance(run, dict):
        return run.get("id"), run.get("defaultDatasetId")
    return getattr(run, "id", None), getattr(run, "default_dataset_id", None)


def _call_actor(client: ApifyClient, run_input: dict,
                job_id: str | None = None,
                actor_id: str = ACTOR_ID):
    """Start the actor, persist run/dataset ids to the job row BEFORE waiting,
    then block until finish.

    If the server dies while waiting, the run_id + dataset_id stay on the job
    row — the already-paid dataset can be harvested via /api/jobs/{id}/recover
    instead of paying for a second run."""
    run = client.actor(actor_id).start(run_input=run_input)
    run_id, dataset_id = _run_ids(run)
    if job_id:
        db.set_job_run(job_id, run_id, dataset_id)
    log("info", "scrape",
        f"Run {run_id} en curso · dataset {dataset_id} (recuperable)", job_id)
    run = client.run(run_id).wait_for_finish()
    run_id, dataset_id = _run_ids(run)
    if job_id:
        db.set_job_run(job_id, run_id, dataset_id)
    return run


def _to_int(v) -> int | None:
    if v is None:
        return None
    try:
        return int(v)
    except (TypeError, ValueError):
        m = re.search(r"[\d.,]+", str(v).replace("\xa0", ""))
        return int(float(m.group(0).replace(",", ""))) if m else None


def _item_owner(item: dict) -> str | None:
    """Channel slug for a scraped video item."""
    ch_url = item.get("channelUrl") or ""
    if ch_url:
        return username_from_url(ch_url)
    name = item.get("channelName")
    if name:
        return re.sub(r"[^A-Za-z0-9._-]", "", name.replace(" ", "")) or None
    return None


def _valid_video_items(items: list[dict], job_id: str | None = None) -> list[dict]:
    """Drop error rows ({error, note}) the actor emits for failed inputs."""
    out = []
    for item in items:
        if item.get("error"):
            log("warn", "scrape",
                f"Item con error {item.get('error')}: {item.get('note', '')}", job_id)
            continue
        if not item.get("id"):
            continue
        out.append(item)
    return out


def _upsert_channel(item: dict, username: str, channel_url: str,
                    language: str, now: str) -> None:
    """Create/refresh the channel row with the metadata embedded in video items."""
    db.execute(
        """INSERT INTO profile
               (username, full_name, biography, followers_count, posts_count,
                profile_pic_url, banner_url, channel_id, joined_date, location,
                total_views, verified, links_json,
                url, language, scraped_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(username) DO UPDATE SET
               full_name=COALESCE(excluded.full_name, profile.full_name),
               biography=COALESCE(excluded.biography, profile.biography),
               followers_count=COALESCE(excluded.followers_count, profile.followers_count),
               posts_count=COALESCE(excluded.posts_count, profile.posts_count),
               profile_pic_url=COALESCE(excluded.profile_pic_url, profile.profile_pic_url),
               banner_url=COALESCE(excluded.banner_url, profile.banner_url),
               channel_id=COALESCE(excluded.channel_id, profile.channel_id),
               joined_date=COALESCE(excluded.joined_date, profile.joined_date),
               location=COALESCE(excluded.location, profile.location),
               total_views=COALESCE(excluded.total_views, profile.total_views),
               verified=COALESCE(excluded.verified, profile.verified),
               links_json=COALESCE(excluded.links_json, profile.links_json),
               url=excluded.url, language=excluded.language,
               stub=0,
               scraped_at=excluded.scraped_at""",
        (username, item.get("channelName"), item.get("channelDescription"),
         _to_int(item.get("numberOfSubscribers")),
         _to_int(item.get("channelTotalVideos")),
         item.get("channelAvatarUrl"), item.get("channelBannerUrl"),
         item.get("channelId"), item.get("channelJoinedDate"),
         item.get("channelLocation"),
         _to_int(item.get("channelTotalViews")),
         1 if item.get("isChannelVerified") else 0,
         json.dumps(item.get("channelDescriptionLinks") or []),
         channel_url, language, now),
    )


def _persist_channel_items(items: list[dict], channel_url: str, username: str,
                           language: str, job_id: str | None = None) -> list[str]:
    """Upsert the channel row + every dataset item. Returns post ids."""
    now = datetime.now(timezone.utc).isoformat()
    items = _valid_video_items(items, job_id)
    if items:
        _upsert_channel(items[0], username, channel_url, language, now)
    else:
        db.execute(
            """INSERT INTO profile (username, url, language, scraped_at)
               VALUES (?,?,?,?)
               ON CONFLICT(username) DO UPDATE SET
                   url=excluded.url, language=excluded.language,
                   scraped_at=excluded.scraped_at""",
            (username, channel_url, language, now),
        )
    ids: list[str] = []
    for item in items:
        db.upsert_post(item, username, now)
        ids.append(item["id"])
    log("ok", "scrape", f"{len(ids)} videos guardados para @{username}", job_id)
    return ids


def _persist_url_items(items: list[dict], username: str, source: str,
                       job_id: str | None = None) -> list[str]:
    """Upsert dataset items scraped by direct video URL. Returns post ids."""
    now = datetime.now(timezone.utc).isoformat()
    ids: list[str] = []
    for item in _valid_video_items(items, job_id):
        owner = _item_owner(item) or username
        if source == "manual":
            db.ensure_stub_profile(owner, now)
        db.upsert_post(item, owner, now, source=source)
        ids.append(item["id"])
    return ids


def scrape_channel_videos(
    channel_url: str,
    language: str,
    results_limit: int = 30,
    only_newer_than: str | None = None,
    job_id: str | None = None,
) -> int:
    """Blocking worker: run the actor, persist channel + videos to SQLite."""
    if not APIFY_API_TOKEN:
        raise ApifyError("APIFY_API_TOKEN is not set in backend/.env")

    client = ApifyClient(APIFY_API_TOKEN)
    run_input: dict = {
        "startUrls": [{"url": channel_url}],
        "maxResults": results_limit,
        "maxResultsShorts": 0,
        "maxResultStreams": 0,
        "sortVideosBy": "NEWEST",
        # free YouTube captions → feeds the Transcription tab (engine
        # 'youtube-subtitles') and avoids an OpenAI transcription call.
        "downloadSubtitles": True,
        "preferAutoGeneratedSubtitles": True,
    }
    if only_newer_than:
        # accepts "YYYY-MM-DD" or relative e.g. "30 days"
        run_input["oldestPostDate"] = only_newer_than

    log("step", "scrape", f"Lanzando actor {ACTOR_ID} · url={channel_url} · limit={results_limit}", job_id)
    run = _call_actor(client, run_input, job_id)
    status = (run.get("status") if isinstance(run, dict)
              else getattr(run, "status", "UNKNOWN"))
    log("info", "scrape", f"Run terminado · status={status}", job_id)

    items = _dataset_items(client, run, job_id)
    log("info", "scrape", f"{len(items)} items recibidos del dataset", job_id)

    username = username_from_url(channel_url)
    _record_run_cost(run, "scrape-profile", profile_username=username,
                     job_id=job_id, items=len(items))
    return len(_persist_channel_items(items, channel_url, username, language, job_id))


def scrape_videos_by_urls(
    video_urls: list[str],
    username: str,
    job_id: str | None = None,
    source: str = "profile",
) -> int:
    """Refresh metrics for a targeted list of video URLs.

    Cheap alternative to channel scrolling: each URL costs one result.
    """
    if not APIFY_API_TOKEN:
        raise ApifyError("APIFY_API_TOKEN is not set in backend/.env")
    if not video_urls:
        return 0

    client = ApifyClient(APIFY_API_TOKEN)
    run_input = {
        "startUrls": [{"url": u} for u in video_urls],
        "maxResults": len(video_urls),
        "maxResultsShorts": 0,
        "maxResultStreams": 0,
        "downloadSubtitles": True,
        "preferAutoGeneratedSubtitles": True,
    }
    log("step", "scrape", f"Lanzando actor (refresh {len(video_urls)} videos por URL)", job_id)
    run = _call_actor(client, run_input, job_id)
    items = _dataset_items(client, run, job_id)
    _record_run_cost(
        run, "saved-posts-refresh" if source == "manual" else "refresh-posts",
        profile_username=None if source == "manual" else username,
        job_id=job_id, items=len(items))
    ids = _persist_url_items(items, username, source, job_id)
    log("ok", "scrape", f"{len(ids)}/{len(video_urls)} videos refrescados", job_id)
    return len(ids)


def scrape_video_comments(video_url: str, results_limit: int = 100,
                          job_id: str | None = None,
                          post_id: str | None = None) -> list[dict]:
    """Run the comments actor for a single video URL."""
    if not APIFY_API_TOKEN:
        raise ApifyError("APIFY_API_TOKEN is not set in backend/.env")
    client = ApifyClient(APIFY_API_TOKEN)
    run_input = {
        "startUrls": [{"url": video_url}],
        "maxComments": results_limit,
    }
    log("step", "comments", f"Lanzando actor (comments) · {video_url}", job_id)
    run = _call_actor(client, run_input, job_id, actor_id=COMMENTS_ACTOR_ID)
    items = _dataset_items(client, run, job_id)
    _record_run_cost(run, "comments", actor_id=COMMENTS_ACTOR_ID,
                     post_id=post_id, job_id=job_id, items=len(items))
    # Normalize field names to the shape the comment table expects.
    out: list[dict] = []
    for i, c in enumerate(items):
        if c.get("success") is False or c.get("error"):
            log("warn", "comments",
                f"Comentarios no disponibles: {c.get('code') or c.get('error') or ''}",
                job_id)
            continue
        text = c.get("text") or c.get("comment") or c.get("content")
        if text is None and not any(k in c for k in ("author", "authorName", "channelName")):
            continue
        out.append({
            "id": c.get("id") or c.get("commentId") or f"{post_id}-{i}",
            "text": text or "",
            "ownerUsername": (c.get("author") or c.get("authorName")
                              or c.get("channelName") or c.get("ownerUsername") or "?"),
            "likesCount": _to_int(c.get("likesCount") or c.get("likes")
                                  or c.get("likeCount")) or 0,
            "timestamp": (c.get("timestamp") or c.get("date")
                          or c.get("publishedAt") or c.get("publishedTimeText")
                          or ""),
            "raw": c,
        })
    log("ok", "comments", f"{len(out)} comentarios recibidos", job_id)
    return out


# ---------- Orphaned-run recovery ----------
# If the server dies mid-scrape, the paid-for Apify dataset is still there.
# These helpers re-harvest it by dataset id — no new actor run, no new cost.


def _recover_items(client: ApifyClient, dataset_id: str,
                   job_id: str | None = None) -> list[dict]:
    log("step", "scrape", f"Recuperando dataset huérfano {dataset_id}…", job_id)
    return _dataset_items(client, {"defaultDatasetId": dataset_id}, job_id)


def _record_recovered_cost(client: ApifyClient, run_id: str | None,
                           operation: str, username: str | None,
                           job_id: str | None, items: int) -> None:
    if not run_id:
        return
    try:
        run = client.run(run_id).get()
    except Exception:  # noqa: BLE001 — cost logging must never break recovery
        return
    if run:
        _record_run_cost(run, operation, profile_username=username,
                         job_id=job_id, items=items)


def recover_channel_videos(dataset_id: str, username: str, language: str = "auto",
                           run_id: str | None = None,
                           job_id: str | None = None) -> list[str]:
    """Harvest the dataset of a finished-but-interrupted channel scrape."""
    client = ApifyClient(APIFY_API_TOKEN)
    items = _recover_items(client, dataset_id, job_id)
    _record_recovered_cost(client, run_id, "scrape-profile",
                           username, job_id, len(items))
    url = f"https://www.youtube.com/@{username}"
    return _persist_channel_items(items, url, username, language, job_id)


def recover_url_videos(dataset_id: str, username: str | None = None,
                       source: str = "manual", run_id: str | None = None,
                       job_id: str | None = None) -> list[str]:
    """Harvest the dataset of a finished-but-interrupted video-URL scrape."""
    client = ApifyClient(APIFY_API_TOKEN)
    items = _recover_items(client, dataset_id, job_id)
    _record_recovered_cost(
        client, run_id,
        "saved-posts-refresh" if source == "manual" else "refresh-posts",
        None if source == "manual" else username, job_id, len(items))
    return _persist_url_items(items, username or "manual", source, job_id)
