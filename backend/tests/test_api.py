"""API regression tests — categories, clips, jobs, post payloads.

Runs fully isolated: conftest points DATA_DIR at a temp dir before the app
imports config, so this never touches the real DB/media. No network needed —
everything that would call Apify/ffmpeg is tested via its guard paths.
"""
from app import db
from conftest import wait_job


# ---------- categories ----------

def test_categories_list_empty(client):
    assert client.get("/api/categories").status_code == 200


def test_category_create_and_dedupe(client):
    r = client.post("/api/categories", json={"name": "Ganadores"})
    assert r.status_code == 200
    cat = r.json()
    assert cat["name"] == "Ganadores"
    assert cat["color"]  # auto-assigned from palette

    # same name → returns existing row, not a duplicate
    r2 = client.post("/api/categories", json={"name": "Ganadores"})
    assert r2.json()["id"] == cat["id"]


def test_category_name_required(client):
    assert client.post("/api/categories", json={"name": "   "}).status_code == 400


def test_category_delete_removes_assignments(client, seed_post):
    pid = seed_post(post_id="cat-del")
    cat = client.post("/api/categories", json={"name": "Temp"}).json()
    client.put(f"/api/posts/{pid}/categories", json={"category_ids": [cat["id"]]})
    assert db.q("SELECT * FROM post_category WHERE post_id=?", (pid,))

    assert client.delete(f"/api/categories/{cat['id']}").json()["ok"]
    assert db.q("SELECT * FROM post_category WHERE category_id=?",
              (cat["id"],)) == []


def test_post_category_assignment(client, seed_post):
    pid = seed_post(post_id="cat-assign")
    cat = client.post("/api/categories", json={"name": "Asignada"}).json()

    r = client.put(f"/api/posts/{pid}/categories",
                   json={"category_ids": [cat["id"]]})
    assert r.status_code == 200
    assert [c["name"] for c in r.json()["categories"]] == ["Asignada"]

    # categories surface in the list payload (feeds the FilterBar predicate)
    posts = client.get("/api/profiles/acct1/posts").json()
    row = next(p for p in posts if p["id"] == pid)
    assert [c["name"] for c in row["categories"]] == ["Asignada"]

    # clearing works
    r = client.put(f"/api/posts/{pid}/categories", json={"category_ids": []})
    assert r.json()["categories"] == []


def test_assign_categories_404(client):
    r = client.put("/api/posts/nope/categories", json={"category_ids": [1]})
    assert r.status_code == 404


# ---------- clips ----------

def test_clips_requires_video_type(client, seed_post):
    pid = seed_post(post_id="clip-img", ptype="Image")
    assert client.post(f"/api/posts/{pid}/clips").status_code == 400


def test_clips_accepts_short_and_stream(client, seed_post):
    """YouTube Shorts/Streams are videos — clip detection must not 400."""
    for t in ("Short", "Stream"):
        pid = seed_post(post_id=f"clip-{t.lower()}", ptype=t)
        r = client.post(f"/api/posts/{pid}/clips")
        assert r.status_code == 200 and "job_id" in r.json()
        wait_job(client, r.json()["job_id"])


def test_clips_404_on_missing_post(client):
    assert client.post("/api/posts/nope/clips").status_code == 404


def test_list_clips_empty(client, seed_post):
    pid = seed_post(post_id="clip-list")
    assert client.get(f"/api/posts/{pid}/clips").json() == []


def test_clips_job_errors_without_downloaded_media(client, seed_post):
    """The endpoint starts a job; with no video asset it must fail visibly —
    this is the error the UI progress bar surfaces to the user."""
    pid = seed_post(post_id="clip-nomedia")
    r = client.post(f"/api/posts/{pid}/clips")
    assert r.status_code == 200 and "job_id" in r.json()

    job = wait_job(client, r.json()["job_id"])
    assert job["status"] == "error"
    assert "video" in (job["detail"] or "").lower()


# ---------- jobs ----------

def test_job_status_404(client):
    assert client.get("/api/jobs/definitely-not-a-job").status_code == 404


def test_recent_jobs_lists_runs(client, seed_post):
    pid = seed_post(post_id="job-listed")
    jid = client.post(f"/api/posts/{pid}/clips").json()["job_id"]
    wait_job(client, jid)
    jobs = client.get("/api/jobs").json()
    assert any(j["id"] == jid and j["status"] == "error" for j in jobs)


# ---------- post payloads / deletion ----------

def test_post_detail_shape(client, seed_post):
    pid = seed_post(post_id="detail-shape")
    r = client.get(f"/api/posts/{pid}")
    assert r.status_code == 200
    body = r.json()
    assert body["id"] == pid
    for key in ("categories", "clips", "media"):
        assert key in body, f"missing {key} in post detail"


def test_saved_posts_endpoint(client, seed_post):
    seed_post(post_id="saved-1", username="other", source="manual",
              url="https://www.youtube.com/watch?v=ABC123xyz00")
    rows = client.get("/api/saved-posts").json()
    assert any(p["id"] == "saved-1" for p in rows)


def test_delete_post_cleans_children(client, seed_post):
    pid = seed_post(post_id="del-me")
    cat = client.post("/api/categories", json={"name": "Cascade"}).json()
    client.put(f"/api/posts/{pid}/categories", json={"category_ids": [cat["id"]]})

    assert client.delete(f"/api/posts/{pid}").json()["ok"]
    assert db.q("SELECT * FROM post WHERE id=?", (pid,)) == []
    assert db.q("SELECT * FROM post_category WHERE post_id=?", (pid,)) == []
    assert db.q("SELECT * FROM clip WHERE post_id=?", (pid,)) == []


def test_health(client):
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json()["ok"] is True
    assert r.json()["media_backend"] == "local"  # tests isolate MEDIA_DIR


# ---------- media serving ----------

def test_media_route_serves_staged_file(client):
    from app.config import MEDIA_DIR
    d = MEDIA_DIR / "media-route-post"
    d.mkdir(parents=True, exist_ok=True)
    (d / "image.jpg").write_bytes(b"\xff\xd8\xff fake jpg")
    r = client.get("/media/media-route-post/image.jpg")
    assert r.status_code == 200
    assert r.content == b"\xff\xd8\xff fake jpg"


def test_media_route_404_unknown(client):
    assert client.get("/media/nope/nothing.jpg").status_code == 404


def test_media_route_blocks_traversal(client):
    # '..' escapes MEDIA_DIR → must not leak sibling files
    assert client.get("/media/../analyzer.db").status_code in (404, 400)


# ---------- auth ----------

def test_hash_verify_roundtrip():
    from app import auth
    h = auth.hash_password("s3cret-pw")
    assert h.startswith("pbkdf2$")
    old = auth.APP_PASSWORD_HASH
    auth.APP_PASSWORD_HASH = h
    try:
        assert auth.verify_password("s3cret-pw")
        assert not auth.verify_password("wrong")
    finally:
        auth.APP_PASSWORD_HASH = old


def test_token_sign_verify_and_tamper():
    from app import auth
    old = (auth.APP_USER, auth.APP_PASSWORD)
    auth.APP_USER, auth.APP_PASSWORD = "oscar", "pw123456"
    try:
        tok = auth.issue_token()
        assert auth.verify_token(tok)
        assert not auth.verify_token(tok[:-4] + "zzzz")  # tampered sig
        assert not auth.verify_token("garbage")
    finally:
        auth.APP_USER, auth.APP_PASSWORD = old


def test_auth_gate_blocks_and_lets_login(client):
    from app import auth
    old = (auth.APP_USER, auth.APP_PASSWORD)
    auth.APP_USER, auth.APP_PASSWORD = "oscar", "pw123456"
    try:
        assert auth.auth_enabled()
        # protected routes blocked without cookie
        assert client.get("/api/profiles").status_code == 401
        assert client.get("/media/x/y.jpg").status_code == 401
        # open paths still pass
        assert client.get("/api/health").status_code == 200
        assert client.get("/api/auth/check").json()["required"] is True
        # wrong creds → generic 401 (no enumeration)
        assert client.post("/api/auth/login",
                           json={"username": "oscar", "password": "nope"}
                           ).status_code == 401
        # correct creds → cookie + access
        r = client.post("/api/auth/login",
                        json={"username": "oscar", "password": "pw123456"})
        assert r.status_code == 200
        assert auth.COOKIE_NAME in r.cookies
        assert client.get("/api/profiles").status_code == 200
        # logout clears it
        client.post("/api/auth/logout")
        assert client.get("/api/profiles").status_code == 401
    finally:
        auth.APP_USER, auth.APP_PASSWORD = old
        auth._ATTEMPTS.clear()


def test_login_rate_limit(client):
    from app import auth
    old = (auth.APP_USER, auth.APP_PASSWORD)
    auth.APP_USER, auth.APP_PASSWORD = "oscar", "pw123456"
    try:
        auth._ATTEMPTS.clear()
        for _ in range(auth.LOGIN_MAX_ATTEMPTS):
            client.post("/api/auth/login",
                        json={"username": "oscar", "password": "bad"})
        # next attempt — even with the RIGHT password — is throttled
        r = client.post("/api/auth/login",
                        json={"username": "oscar", "password": "pw123456"})
        assert r.status_code == 429
    finally:
        auth.APP_USER, auth.APP_PASSWORD = old
        auth._ATTEMPTS.clear()


def test_auth_disabled_when_no_creds(client):
    # default test env has no APP_USER → gate is a no-op
    from app import auth
    assert not auth.auth_enabled()
    assert client.get("/api/profiles").status_code == 200


# ---------- Orphaned-run recovery ----------

import json as _json


def _mk_job(job_id: str, kind: str = "scrape", status: str = "error",
            username: str | None = "acct1", dataset_id: str | None = "ds-1",
            run_id: str | None = "run-1", params: dict | None = None) -> None:
    db.create_job(job_id, kind, username, "2026-01-01T00:00:00Z",
                  _json.dumps(params) if params else None)
    db.set_job_run(job_id, run_id, dataset_id)
    if status != "running":
        db.finish_job(job_id, status, "interrupted by restart",
                      "2026-01-01T00:01:00Z")


def test_set_job_run_persists_ids():
    _mk_job("j-run", status="running", dataset_id="ds-x", run_id="run-x")
    row = db.qone(
        "SELECT run_id, dataset_id, params FROM job WHERE id=?", ("j-run",))
    assert row["run_id"] == "run-x"
    assert row["dataset_id"] == "ds-x"


def test_recover_job_404(client):
    assert client.post("/api/jobs/nope/recover").status_code == 404


def test_recover_running_job_409(client):
    _mk_job("j-live", status="running")
    assert client.post("/api/jobs/j-live/recover").status_code == 409


def test_recover_wrong_kind_400(client):
    _mk_job("j-kind", kind="transcribe", status="error")
    r = client.post("/api/jobs/j-kind/recover")
    assert r.status_code == 400
    assert "not recoverable" in r.json()["detail"]


def test_recover_without_dataset_400(client):
    _mk_job("j-nodataset", status="error", dataset_id=None, run_id=None)
    r = client.post("/api/jobs/j-nodataset/recover")
    assert r.status_code == 400
    assert "dataset" in r.json()["detail"].lower()


def test_recover_profile_job_harvests_dataset(client, seed_post, monkeypatch):
    from app import apify_service, downloader

    seed_post(post_id="rp1", username="acct1")
    calls = {}

    def fake_recover(dataset_id, username, language="auto",
                     run_id=None, job_id=None):
        calls.update(dataset_id=dataset_id, username=username,
                     run_id=run_id, language=language)
        return ["rp1"]

    downloads = []
    monkeypatch.setattr(apify_service, "recover_channel_videos", fake_recover)
    monkeypatch.setattr(downloader, "download_post_media",
                        lambda p, job_id=None: downloads.append(p["id"]))

    _mk_job("j-dead", status="error", username="acct1",
            dataset_id="ds-dead", run_id="run-dead",
            params={"mode": "profile", "language": "es"})
    r = client.post("/api/jobs/j-dead/recover")
    assert r.status_code == 200
    body = r.json()
    assert body["recovered_from"] == "j-dead"

    job = wait_job(client, body["job_id"])
    assert job["status"] == "done", job["detail"]
    assert calls == {"dataset_id": "ds-dead", "username": "acct1",
                     "run_id": "run-dead", "language": "es"}
    assert downloads == ["rp1"]   # missing media retried after harvest


def test_recover_url_mode_uses_url_path(client, monkeypatch):
    from app import apify_service, downloader

    calls = {}

    def fake_recover_urls(dataset_id, username=None, source="manual",
                          run_id=None, job_id=None):
        calls.update(dataset_id=dataset_id, source=source, username=username)
        return []

    def boom(*a, **kw):  # channel path must NOT run for mode=urls
        raise AssertionError("recover_channel_videos called for url-mode job")

    monkeypatch.setattr(apify_service, "recover_url_videos", fake_recover_urls)
    monkeypatch.setattr(apify_service, "recover_channel_videos", boom)
    monkeypatch.setattr(downloader, "download_post_media",
                        lambda *a, **kw: None)

    _mk_job("j-urls", status="error", username=None,
            dataset_id="ds-url", run_id="run-url",
            params={"mode": "urls", "source": "manual"})
    r = client.post("/api/jobs/j-urls/recover")
    assert r.status_code == 200
    job = wait_job(client, r.json()["job_id"])
    assert job["status"] == "done", job["detail"]
    assert calls == {"dataset_id": "ds-url", "source": "manual",
                     "username": None}


def test_call_actor_persists_run_ids_before_waiting(client, monkeypatch):
    """scrape_channel_videos must record run_id+dataset_id on the job row so a
    mid-run crash leaves a recoverable dataset behind."""
    from app import apify_service

    class _Run:
        def wait_for_finish(self):
            return {"id": "run-A", "defaultDatasetId": "ds-A",
                    "status": "SUCCEEDED", "usage": {}}

        def get(self):
            return self.wait_for_finish()

    class _Actor:
        def start(self, run_input=None):
            return {"id": "run-A", "defaultDatasetId": "ds-A",
                    "status": "RUNNING"}

    class _Dataset:
        def iterate_items(self):
            return iter([{"id": "ip1", "title": "Demo video",
                          "url": "https://www.youtube.com/watch?v=ip1",
                          "channelName": "Acct One",
                          "channelUrl": "https://www.youtube.com/@acct1",
                          "date": "2026-01-02T00:00:00Z"}])

    class _Client:
        def __init__(self, token):
            pass

        def actor(self, actor_id):
            return _Actor()

        def run(self, run_id):
            return _Run()

        def dataset(self, ds_id):
            return _Dataset()

    monkeypatch.setattr(apify_service, "ApifyClient", _Client)
    monkeypatch.setattr(apify_service, "APIFY_API_TOKEN", "tok")

    db.create_job("j-actor", "scrape", "acct1", "2026-01-01T00:00:00Z")
    saved = apify_service.scrape_channel_videos(
        "https://www.youtube.com/@acct1", "auto", job_id="j-actor")

    assert saved == 1
    row = db.qone(
        "SELECT run_id, dataset_id FROM job WHERE id=?", ("j-actor",))
    assert row["run_id"] == "run-A"
    assert row["dataset_id"] == "ds-A"
    assert db.qone("SELECT id FROM post WHERE id='ip1'")


def test_landing_and_privacy_pages_public(client):
    """Google OAuth review needs public app-info pages (no login wall)."""
    r = client.get("/landing")
    assert r.status_code == 200
    assert "YT Analyzer" in r.text
    assert "/privacy" in r.text
    r = client.get("/privacy")
    assert r.status_code == 200
    assert "Google Drive" in r.text
