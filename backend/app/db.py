import json
import re
import sqlite3
import threading
from pathlib import Path

from .config import DB_PATH

_local = threading.local()

SCHEMA = """
CREATE TABLE IF NOT EXISTS profile (
    username        TEXT PRIMARY KEY,
    full_name       TEXT,
    biography       TEXT,
    followers_count INTEGER,
    follows_count   INTEGER,
    posts_count     INTEGER,
    profile_pic_url TEXT,
    profile_pic_path TEXT,
    banner_url      TEXT,             -- channelBannerUrl
    channel_id      TEXT,             -- UC… channel id
    joined_date     TEXT,             -- channelJoinedDate
    location        TEXT,             -- channelLocation (country)
    total_views     INTEGER,          -- channelTotalViews (all-time channel views)
    verified        INTEGER DEFAULT 0, -- isChannelVerified
    links_json      TEXT,             -- channelDescriptionLinks [{text,url}]
    url             TEXT,
    language        TEXT DEFAULT 'auto',
    stub            INTEGER DEFAULT 0,  -- 1 = auto-created owner of a manually saved post
    scraped_at      TEXT
);

CREATE TABLE IF NOT EXISTS post (
    id              TEXT PRIMARY KEY,
    short_code      TEXT,            -- YouTube video id
    type            TEXT,            -- Video | Short | Stream
    product_type    TEXT,
    profile_username TEXT REFERENCES profile(username),
    caption         TEXT,            -- video title
    description     TEXT,            -- full video description
    hashtags_json   TEXT,
    mentions_json   TEXT,
    url             TEXT,
    timestamp       TEXT,            -- upload date
    likes_count     INTEGER,
    comments_count  INTEGER,
    video_play_count INTEGER,        -- viewCount
    video_duration  REAL,            -- seconds
    is_pinned       INTEGER DEFAULT 0,
    display_url     TEXT,            -- thumbnailUrl
    video_url       TEXT,
    audio_url       TEXT,
    alt_text        TEXT,
    first_comment   TEXT,
    latest_comments_json TEXT,
    comments_turned_off INTEGER DEFAULT 0, -- commentsTurnedOff
    is_age_restricted INTEGER DEFAULT 0,   -- isAgeRestricted
    is_members_only INTEGER DEFAULT 0,     -- isMembersOnly
    is_paid_content INTEGER DEFAULT 0,     -- isPaidContent (contains paid promotion)
    description_links_json TEXT,           -- descriptionLinks [{text,url}]
    translated_title TEXT,                 -- translatedTitle (when language param used)
    translated_text TEXT,                  -- translatedText
    location        TEXT,                  -- video geotag, rarely populated
    collaborators_json TEXT,               -- collaborators []
    subtitles_json  TEXT,                  -- subtitles (needs downloadSubtitles input)
    ai_summary      TEXT,                  -- aiVideoSummary
    ai_description  TEXT,                  -- aiVideoDescription
    raw_json        TEXT,
    source          TEXT DEFAULT 'profile',  -- 'profile' | 'manual' (saved by URL)
    scraped_at      TEXT
);
CREATE INDEX IF NOT EXISTS idx_post_profile ON post(profile_username);
CREATE INDEX IF NOT EXISTS idx_post_timestamp ON post(timestamp DESC);

CREATE TABLE IF NOT EXISTS media_asset (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id     TEXT REFERENCES post(id),
    kind        TEXT,                -- video | audio | image
    n_slide     INTEGER,
    source_url  TEXT,
    local_path  TEXT,
    downloaded  INTEGER DEFAULT 0,
    UNIQUE(post_id, kind, n_slide)
);

CREATE TABLE IF NOT EXISTS transcript (
    post_id     TEXT PRIMARY KEY REFERENCES post(id),
    text        TEXT,
    segments_json TEXT,               -- [{start,end,text},...] when engine supports timestamps
    engine      TEXT,
    language    TEXT,
    status      TEXT DEFAULT 'pending',   -- pending | done | error
    error       TEXT,
    updated_at  TEXT
);

CREATE TABLE IF NOT EXISTS comment (
    id          TEXT PRIMARY KEY,
    post_id     TEXT REFERENCES post(id),
    text        TEXT,
    owner_username TEXT,
    likes_count INTEGER,
    timestamp   TEXT,
    raw_json    TEXT
);

CREATE TABLE IF NOT EXISTS note (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id     TEXT REFERENCES post(id),
    kind        TEXT DEFAULT 'general',   -- general | works | doesnt_work
    text        TEXT,
    created_at  TEXT
);

CREATE TABLE IF NOT EXISTS job (
    id          TEXT PRIMARY KEY,
    kind        TEXT,                -- scrape | recover | download | transcribe | comments | clips
    status      TEXT,                -- running | done | error
    detail      TEXT,
    username    TEXT,
    run_id      TEXT,                -- Apify run id (set at actor start)
    dataset_id  TEXT,                -- Apify dataset — lets an interrupted job
                                     -- harvest the already-paid results
    params      TEXT,                -- JSON: recovery context (mode, source…)
    created_at  TEXT,
    finished_at TEXT
);

CREATE TABLE IF NOT EXISTS api_cost (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at  TEXT,
    provider    TEXT,                -- 'apify' | 'openai'
    service     TEXT,                -- actor id or model name
    operation   TEXT,                -- scrape-profile | refresh-posts | saved-posts-refresh | comments | transcribe
    profile_username TEXT,
    post_id     TEXT,
    job_id      TEXT,
    units       REAL,                -- compute units (apify) | minutes (openai)
    unit_kind   TEXT,                -- 'compute_units' | 'minutes'
    items       INTEGER,             -- dataset results count
    cost_usd    REAL,
    estimated   INTEGER DEFAULT 1,   -- 0 = reported by provider, 1 = computed estimate
    detail      TEXT                 -- json: run id, usage breakdown
);
CREATE INDEX IF NOT EXISTS idx_cost_created ON api_cost(created_at DESC);

CREATE TABLE IF NOT EXISTS category (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT UNIQUE,
    color       TEXT,
    created_at  TEXT
);

CREATE TABLE IF NOT EXISTS post_category (
    post_id     TEXT REFERENCES post(id),
    category_id INTEGER REFERENCES category(id),
    UNIQUE(post_id, category_id)
);

CREATE TABLE IF NOT EXISTS clip (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id     TEXT REFERENCES post(id),
    n           INTEGER,
    start_s     REAL,
    end_s       REAL,
    thumb_path  TEXT,
    UNIQUE(post_id, n)
);

-- Free-form text the user writes about a video's thumbnail
-- (extracted texts, hooks, visual analysis). One row per post.
CREATE TABLE IF NOT EXISTS thumb_note (
    post_id     TEXT PRIMARY KEY REFERENCES post(id),
    text        TEXT,
    updated_at  TEXT
);

-- Map media files stored remotely (Google Drive) by their path relative to
-- MEDIA_DIR. Covers every file kind: media_asset files and clip thumbs —
-- any consumer resolves via rel_path.
CREATE TABLE IF NOT EXISTS remote_file (
    rel_path    TEXT PRIMARY KEY,
    file_id     TEXT NOT NULL,
    size        INTEGER,
    public      INTEGER DEFAULT 0,
    uploaded_at TEXT
);
"""


def get_conn() -> sqlite3.Connection:
    conn = getattr(_local, "conn", None)
    if conn is None:
        DB_PATH.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(DB_PATH, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        _local.conn = conn
    return conn


def init_db() -> None:
    conn = get_conn()
    conn.executescript(SCHEMA)
    conn.commit()
    from .logs import init_log_table
    init_log_table(conn.executescript)
    # Lightweight migrations for DBs created before a column existed
    for stmt in (
        "ALTER TABLE transcript ADD COLUMN segments_json TEXT",
        "ALTER TABLE post ADD COLUMN source TEXT DEFAULT 'profile'",
        "ALTER TABLE remote_file ADD COLUMN public INTEGER DEFAULT 0",
        "ALTER TABLE job ADD COLUMN run_id TEXT",
        "ALTER TABLE job ADD COLUMN dataset_id TEXT",
        "ALTER TABLE job ADD COLUMN params TEXT",
        "ALTER TABLE profile ADD COLUMN stub INTEGER DEFAULT 0",
        "ALTER TABLE post ADD COLUMN description TEXT",
        "ALTER TABLE profile ADD COLUMN banner_url TEXT",
        "ALTER TABLE profile ADD COLUMN channel_id TEXT",
        "ALTER TABLE profile ADD COLUMN joined_date TEXT",
        "ALTER TABLE profile ADD COLUMN location TEXT",
        "ALTER TABLE profile ADD COLUMN total_views INTEGER",
        "ALTER TABLE profile ADD COLUMN verified INTEGER DEFAULT 0",
        "ALTER TABLE profile ADD COLUMN links_json TEXT",
        "ALTER TABLE post ADD COLUMN comments_turned_off INTEGER DEFAULT 0",
        "ALTER TABLE post ADD COLUMN is_age_restricted INTEGER DEFAULT 0",
        "ALTER TABLE post ADD COLUMN is_members_only INTEGER DEFAULT 0",
        "ALTER TABLE post ADD COLUMN is_paid_content INTEGER DEFAULT 0",
        "ALTER TABLE post ADD COLUMN description_links_json TEXT",
        "ALTER TABLE post ADD COLUMN translated_title TEXT",
        "ALTER TABLE post ADD COLUMN translated_text TEXT",
        "ALTER TABLE post ADD COLUMN location TEXT",
        "ALTER TABLE post ADD COLUMN collaborators_json TEXT",
        "ALTER TABLE post ADD COLUMN subtitles_json TEXT",
        "ALTER TABLE post ADD COLUMN ai_summary TEXT",
        "ALTER TABLE post ADD COLUMN ai_description TEXT",
    ):
        try:
            conn.execute(stmt)
        except sqlite3.OperationalError:   # column already exists
            pass
    conn.commit()


def q(sql: str, params: tuple = ()) -> list[dict]:
    cur = get_conn().execute(sql, params)
    return [dict(r) for r in cur.fetchall()]


def qone(sql: str, params: tuple = ()) -> dict | None:
    rows = q(sql, params)
    return rows[0] if rows else None


def execute(sql: str, params: tuple = ()) -> int:
    conn = get_conn()
    cur = conn.execute(sql, params)
    conn.commit()
    return cur.lastrowid


def upsert_profile(p: dict, language: str, scraped_at: str) -> None:
    """Persist a channel dict ({username|handle, channelName|fullName,
    channelDescription|biography, numberOfSubscribers|followersCount,
    channelTotalVideos|postsCount, url})."""
    execute(
        """INSERT INTO profile (username, full_name, biography, followers_count,
               posts_count, profile_pic_url, banner_url, channel_id, joined_date,
               location, total_views, verified, links_json, url, language, scraped_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(username) DO UPDATE SET
               full_name=excluded.full_name, biography=excluded.biography,
               followers_count=excluded.followers_count,
               posts_count=excluded.posts_count, profile_pic_url=excluded.profile_pic_url,
               banner_url=COALESCE(excluded.banner_url, profile.banner_url),
               channel_id=COALESCE(excluded.channel_id, profile.channel_id),
               joined_date=COALESCE(excluded.joined_date, profile.joined_date),
               location=COALESCE(excluded.location, profile.location),
               total_views=COALESCE(excluded.total_views, profile.total_views),
               verified=COALESCE(excluded.verified, profile.verified),
               links_json=COALESCE(excluded.links_json, profile.links_json),
               url=excluded.url, language=excluded.language,
               stub=0, scraped_at=excluded.scraped_at""",
        (
            p["username"], p.get("channelName") or p.get("fullName"),
            p.get("channelDescription") or p.get("biography"),
            _num(p.get("numberOfSubscribers") or p.get("followersCount")),
            _num(p.get("channelTotalVideos") or p.get("postsCount")),
            p.get("channelAvatarUrl") or p.get("channelThumbnailUrl")
                or p.get("profilePicUrl"),
            p.get("channelBannerUrl"),
            p.get("channelId"),
            p.get("channelJoinedDate"),
            p.get("channelLocation"),
            _num(p.get("channelTotalViews")),
            1 if p.get("isChannelVerified") else 0,
            json.dumps(p.get("channelDescriptionLinks") or []),
            p.get("channelUrl") or p.get("url"), language, scraped_at,
        ),
    )


def ensure_stub_profile(username: str, scraped_at: str) -> None:
    """Create a minimal profile row so post FK holds for manually saved URLs.
    Hidden from the profile sidebar (stub=1); a real scrape upgrades it."""
    execute(
        "INSERT OR IGNORE INTO profile (username, url, stub, scraped_at) VALUES (?,?,1,?)",
        (username, f"https://www.youtube.com/@{username}", scraped_at),
    )


def _num(v) -> int | None:
    """YouTube metrics arrive as ints or localized strings — coerce or None."""
    if v is None:
        return None
    if isinstance(v, (int, float)):
        return int(v)
    m = re.search(r"[\d.,]+", str(v).replace("\xa0", " "))
    return int(float(m.group(0).replace(",", ""))) if m else None


def _parse_duration(v) -> float | None:
    """'29:54' / '01:02:03' → seconds; numeric pass-through; else None."""
    if v is None:
        return None
    if isinstance(v, (int, float)):
        return float(v)
    parts = str(v).strip().split(":")
    try:
        secs = 0.0
        for p in parts:
            secs = secs * 60 + float(p)
        return secs
    except ValueError:
        return None


def _post_type(item: dict) -> str:
    """Video | Short | Stream — from the URL shape or the actor's own hint."""
    hint = str(item.get("type") or "").lower()
    if "short" in hint:
        return "Short"
    if hint in ("stream", "live", "livestream"):
        return "Stream"
    url = item.get("url") or ""
    if "/shorts/" in url:
        return "Short"
    if "/live/" in url:
        return "Stream"
    return "Video"


def _tags_from(*texts: str | None) -> list[str]:
    out: list[str] = []
    for t in texts:
        for tag in re.findall(r"#([A-Za-z0-9_\u00C0-\u024F]+)", t or ""):
            if tag not in out:
                out.append(tag)
    return out


def _mentions_from(*texts: str | None) -> list[str]:
    out: list[str] = []
    for t in texts:
        for m in re.findall(r"@([A-Za-z0-9._-]{2,})", t or ""):
            if m not in out:
                out.append(m)
    return out


def upsert_post(item: dict, username: str, scraped_at: str,
                source: str = "profile") -> None:
    """Persist one streamers/youtube-scraper dataset item as a video row."""
    title = item.get("title")
    description = item.get("text")
    # thumbnailUrl is sometimes absent (some manual-URL items); the canonical
    # ytimg URL always exists for any public video, so never store NULL.
    thumb = (item.get("thumbnailUrl")
             or f"https://i.ytimg.com/vi/{item['id']}/hqdefault.jpg")
    execute(
        """INSERT INTO post (id, short_code, type, product_type, profile_username,
               caption, description, hashtags_json, mentions_json, url, timestamp,
               likes_count, comments_count, video_play_count, video_duration,
               is_pinned, display_url, video_url, audio_url, alt_text,
               first_comment, latest_comments_json,
               comments_turned_off, is_age_restricted, is_members_only,
               is_paid_content, description_links_json, translated_title,
               translated_text, location, collaborators_json, subtitles_json,
               ai_summary, ai_description,
               raw_json, source, scraped_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(id) DO UPDATE SET
               caption=excluded.caption, description=excluded.description,
               display_url=COALESCE(excluded.display_url, post.display_url),
               hashtags_json=excluded.hashtags_json,
               mentions_json=excluded.mentions_json,
               likes_count=excluded.likes_count,
               comments_count=excluded.comments_count,
               video_play_count=excluded.video_play_count,
               latest_comments_json=excluded.latest_comments_json,
               comments_turned_off=excluded.comments_turned_off,
               is_age_restricted=excluded.is_age_restricted,
               is_members_only=excluded.is_members_only,
               is_paid_content=excluded.is_paid_content,
               description_links_json=excluded.description_links_json,
               translated_title=excluded.translated_title,
               translated_text=excluded.translated_text,
               location=excluded.location,
               collaborators_json=excluded.collaborators_json,
               subtitles_json=excluded.subtitles_json,
               ai_summary=excluded.ai_summary,
               ai_description=excluded.ai_description,
               raw_json=excluded.raw_json,
               -- once manually saved, stays in the saved library
               source=CASE WHEN post.source='manual' THEN 'manual'
                           ELSE excluded.source END,
               scraped_at=excluded.scraped_at""",
        (
            item["id"], item["id"], _post_type(item), item.get("productType"),
            username, title, description,
            json.dumps(item.get("hashtags") or _tags_from(title, description)),
            json.dumps(item.get("mentions") or _mentions_from(description)),
            item.get("url"), item.get("date"), _num(item.get("likes")),
            _num(item.get("commentsCount")), _num(item.get("viewCount")),
            _parse_duration(item.get("duration")), 0,
            thumb, None, None, item.get("alt"),
            item.get("firstComment"),
            json.dumps(item.get("latestComments") or []),
            1 if item.get("commentsTurnedOff") else 0,
            1 if item.get("isAgeRestricted") else 0,
            1 if item.get("isMembersOnly") else 0,
            1 if item.get("isPaidContent") else 0,
            json.dumps(item.get("descriptionLinks") or []),
            item.get("translatedTitle"), item.get("translatedText"),
            item.get("location"),
            json.dumps(item.get("collaborators") or []),
            json.dumps(item.get("subtitles")) if item.get("subtitles") else None,
            item.get("aiVideoSummary"), item.get("aiVideoDescription"),
            json.dumps(item), source, scraped_at,
        ),
    )


def create_job(job_id: str, kind: str, username: str | None, created_at: str,
               params: str | None = None) -> None:
    execute(
        "INSERT OR REPLACE INTO job (id, kind, status, detail, username, params, created_at)"
        " VALUES (?,?,?,?,?,?,?)",
        (job_id, kind, "running", None, username, params, created_at),
    )


def set_job_run(job_id: str, run_id: str | None, dataset_id: str | None) -> None:
    """Record the Apify run/dataset ids as soon as the actor starts so the
    results stay recoverable if the process dies before it finishes."""
    execute(
        "UPDATE job SET run_id=COALESCE(?, run_id), dataset_id=COALESCE(?, dataset_id)"
        " WHERE id=?",
        (run_id, dataset_id, job_id),
    )


def finish_job(job_id: str, status: str, detail: str, finished_at: str) -> None:
    execute(
        "UPDATE job SET status=?, detail=?, finished_at=? WHERE id=?",
        (status, detail, finished_at, job_id),
    )


def record_cost(provider: str, service: str, operation: str, *,
                created_at: str,
                profile_username: str | None = None,
                post_id: str | None = None,
                job_id: str | None = None,
                units: float | None = None,
                unit_kind: str | None = None,
                items: int | None = None,
                cost_usd: float | None = None,
                estimated: int = 1,
                detail: str | None = None) -> None:
    execute(
        """INSERT INTO api_cost (created_at, provider, service, operation,
               profile_username, post_id, job_id, units, unit_kind, items,
               cost_usd, estimated, detail)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        (created_at, provider, service, operation, profile_username, post_id,
         job_id, units, unit_kind, items, cost_usd, estimated, detail),
    )
