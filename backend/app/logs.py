"""Structured pipeline logging — persisted to SQLite, exposed via /api/logs."""
import threading
import traceback
from datetime import datetime, timezone

_local = threading.local()


def _table_sql() -> str:
    return """
    CREATE TABLE IF NOT EXISTS log (
        id      INTEGER PRIMARY KEY AUTOINCREMENT,
        ts      TEXT,
        level   TEXT,                -- info | ok | warn | error | step
        source  TEXT,                -- scrape | download | transcribe | ocr | comments | api
        job_id  TEXT,
        message TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_log_id ON log(id);
    """


def init_log_table(executescript) -> None:
    executescript(_table_sql())


def log(level: str, source: str, message: str, job_id: str | None = None) -> None:
    """Write one log line to the `log` table. Never raises."""
    try:
        from . import db  # late import to avoid circularity
        db.execute(
            "INSERT INTO log (ts, level, source, job_id, message) VALUES (?,?,?,?,?)",
            (datetime.now(timezone.utc).isoformat(), level, source, job_id, message),
        )
    except Exception:  # noqa: BLE001 — logging must never break the pipeline
        print(f"[{level}] [{source}] {message}")


def log_exc(source: str, exc: BaseException, job_id: str | None = None) -> None:
    tb = "".join(traceback.format_exception_only(type(exc), exc)).strip()
    log("error", source, tb, job_id)
