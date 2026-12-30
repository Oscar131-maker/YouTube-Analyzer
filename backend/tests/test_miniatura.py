"""Regression tests — Miniatura endpoints + thumbnail fallback.

Covers the bugs fixed in the thumbnail/miniatura feature set:
- thumb_note table must exist (missing schema caused /saved-posts HTTP 500)
- thumb-text save/edit/clear cycle
- thumb-board upload/serve/delete cycle
- upsert_post thumbnail fallback when the actor omits thumbnailUrl
- display_url backfill on re-scrape conflict
"""
import base64

from app import db

TINY_PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
) + b"\x00" * 200  # pass the endpoint's 100-byte minimum


# ---------- schema regression ----------

def test_thumb_note_table_exists(client):
    """The missing thumb_note table made /api/saved-posts return HTTP 500."""
    tables = [r["name"] for r in db.q(
        "SELECT name FROM sqlite_master WHERE type='table'")]
    assert "thumb_note" in tables
    assert client.get("/api/saved-posts").status_code == 200


# ---------- thumb-text ----------

def test_thumb_text_save_and_readback(client, seed_post):
    pid = seed_post(post_id="tt-1")
    r = client.put(f"/api/posts/{pid}/thumb-text",
                   json={"text": "SE BUSCA\nHook visual fuerte"})
    assert r.status_code == 200
    assert r.json()["text"] == "SE BUSCA\nHook visual fuerte"

    detail = client.get(f"/api/posts/{pid}").json()
    assert detail["thumb_text"] == "SE BUSCA\nHook visual fuerte"


def test_thumb_text_edit_overwrites(client, seed_post):
    pid = seed_post(post_id="tt-2")
    client.put(f"/api/posts/{pid}/thumb-text", json={"text": "v1"})
    client.put(f"/api/posts/{pid}/thumb-text", json={"text": "v2"})
    detail = client.get(f"/api/posts/{pid}").json()
    assert detail["thumb_text"] == "v2"
    rows = db.q("SELECT * FROM thumb_note WHERE post_id=?", (pid,))
    assert len(rows) == 1  # one row per post, never duplicates


def test_thumb_text_empty_clears(client, seed_post):
    pid = seed_post(post_id="tt-3")
    client.put(f"/api/posts/{pid}/thumb-text", json={"text": "algo"})
    r = client.put(f"/api/posts/{pid}/thumb-text", json={"text": "   "})
    assert r.json()["text"] is None
    detail = client.get(f"/api/posts/{pid}").json()
    assert detail["thumb_text"] is None
    assert db.q("SELECT * FROM thumb_note WHERE post_id=?", (pid,)) == []


def test_thumb_text_404_for_unknown_post(client):
    r = client.put("/api/posts/nope-xyz/thumb-text", json={"text": "x"})
    assert r.status_code == 404


# ---------- thumb-board ----------

def test_thumb_board_upload_serve_delete(client, seed_post):
    pid = seed_post(post_id="tb-1")
    r = client.put(f"/api/posts/{pid}/thumb-board",
                   content=TINY_PNG,
                   headers={"Content-Type": "image/png"})
    assert r.status_code == 200
    url = r.json()["url"]
    assert url.endswith("thumb_board.png")

    detail = client.get(f"/api/posts/{pid}").json()
    assert detail["media"]["thumb_board"] == url

    # the file is actually served over HTTP
    served = client.get(url)
    assert served.status_code == 200
    assert served.content[:60] == TINY_PNG[:60]

    # delete removes both the asset row and the media reference
    assert client.delete(f"/api/posts/{pid}/thumb-board").json()["ok"]
    detail = client.get(f"/api/posts/{pid}").json()
    assert detail["media"].get("thumb_board") is None


def test_thumb_board_rejects_tiny_payload(client, seed_post):
    pid = seed_post(post_id="tb-2")
    r = client.put(f"/api/posts/{pid}/thumb-board",
                   content=b"xy", headers={"Content-Type": "image/png"})
    assert r.status_code == 400


def test_thumb_board_overwrite_keeps_single_asset(client, seed_post):
    pid = seed_post(post_id="tb-3")
    for _ in range(2):
        client.put(f"/api/posts/{pid}/thumb-board",
                   content=TINY_PNG, headers={"Content-Type": "image/png"})
    rows = db.q("SELECT * FROM media_asset WHERE post_id=? AND kind='thumb_board'",
                (pid,))
    assert len(rows) == 1


# ---------- thumbnail fallback in upsert ----------

def test_upsert_post_thumbnail_fallback(seed_post):
    """Items without thumbnailUrl get the canonical ytimg URL, never NULL."""
    seed_post(post_id="seed-fk-1")  # creates the acct1 profile (FK)
    db.upsert_post({"id": "abc123xyz00", "title": "t", "url": "u"},
                   "acct1", "2026-01-01T00:00:00Z")
    row = db.qone("SELECT display_url FROM post WHERE id='abc123xyz00'")
    assert row["display_url"] == "https://i.ytimg.com/vi/abc123xyz00/hqdefault.jpg"


def test_upsert_post_keeps_actor_thumbnail(seed_post):
    seed_post(post_id="seed-fk-2")
    db.upsert_post({"id": "keepthumb01", "title": "t",
                    "thumbnailUrl": "https://cdn.example/custom.jpg"},
                   "acct1", "2026-01-01T00:00:00Z")
    row = db.qone("SELECT display_url FROM post WHERE id='keepthumb01'")
    assert row["display_url"] == "https://cdn.example/custom.jpg"


def test_upsert_conflict_backfills_display_url(seed_post):
    """Re-scraping a post whose display_url was missing must backfill it —
    before the fix, the ON CONFLICT clause never updated display_url."""
    seed_post(post_id="seed-fk-3")  # creates the acct1 profile (FK)
    db.execute("INSERT INTO post (id, type, profile_username, display_url)"
               " VALUES ('backfill01', 'Video', 'acct1', NULL)")
    db.upsert_post({"id": "backfill01", "title": "t"},
                   "acct1", "2026-01-02T00:00:00Z")
    row = db.qone("SELECT display_url FROM post WHERE id='backfill01'")
    assert row["display_url"] == "https://i.ytimg.com/vi/backfill01/hqdefault.jpg"
