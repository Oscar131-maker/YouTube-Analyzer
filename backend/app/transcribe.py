"""Transcription via OpenAI audio API.

Default model `whisper-1` (~$0.006/min) supports `verbose_json` with
per-segment timestamps — required for click-to-seek in the transcript tab.
Models like `gpt-4o-mini-transcribe` don't return timestamps; they still
work but `segments` comes back empty.

Also includes a free fallback: YouTube's own captions scraped by the actor
(`subtitles` dataset field) convert straight into transcript rows.
"""
import json
import re
from datetime import datetime, timezone
from pathlib import Path

from openai import OpenAI

from . import db
from .config import OPENAI_API_KEY, TRANSCRIBE_MODEL

_client: OpenAI | None = None

# Published per-minute prices for OpenAI audio transcription models.
_PRICE_PER_MIN = {
    "whisper-1": 0.006,
    "gpt-4o-mini-transcribe": 0.003,
    "gpt-4o-transcribe": 0.006,
    "gpt-4o-transcribe-diarize": 0.006,
}


def _get_client() -> OpenAI:
    global _client
    if _client is None:
        if not OPENAI_API_KEY:
            raise RuntimeError("OPENAI_API_KEY is not set in backend/.env")
        _client = OpenAI(api_key=OPENAI_API_KEY)
    return _client


def _record_cost(duration: float | None, post_id: str | None,
                 job_id: str | None) -> None:
    """Persist the transcription cost. Never raises."""
    try:
        minutes = duration / 60.0 if duration else None
        price = _PRICE_PER_MIN.get(TRANSCRIBE_MODEL, 0.006)
        db.record_cost(
            "openai", TRANSCRIBE_MODEL, "transcribe",
            post_id=post_id, job_id=job_id,
            units=minutes, unit_kind="minutes",
            cost_usd=minutes * price if minutes else None,
            estimated=1,
            detail=json.dumps({"duration_s": duration, "price_per_min": price}),
            created_at=datetime.now(timezone.utc).isoformat(),
        )
    except Exception:  # noqa: BLE001
        pass


def transcribe_file(path: str, language: str | None = None, *,
                    post_id: str | None = None,
                    job_id: str | None = None,
                    duration_hint: float | None = None) -> dict:
    """Transcribe an audio/video file. `language` is an ISO-639-1 code ('es','en')
    or None for auto-detection.

    Returns {"text", "language", "engine", "segments": [{start,end,text},...]}
    — `segments` is [] when the model doesn't support timestamps.
    """
    p = Path(path)
    if not p.exists():
        raise FileNotFoundError(path)

    # Only whisper-1 (and gpt-4o-transcribe-diarize) expose timestamps
    wants_segments = TRANSCRIBE_MODEL == "whisper-1"
    kwargs: dict = {"model": TRANSCRIBE_MODEL}
    if wants_segments:
        kwargs["response_format"] = "verbose_json"
        kwargs["timestamp_granularities"] = ["segment"]
    else:
        kwargs["response_format"] = "json"
    if language and language != "auto":
        kwargs["language"] = language

    with open(p, "rb") as f:
        result = _get_client().audio.transcriptions.create(file=f, **kwargs)

    # Normalize to plain dict — SDK may return a pydantic model or raw dict
    if isinstance(result, dict):
        data = result
    elif hasattr(result, "model_dump"):
        data = result.model_dump()
    else:
        data = {"text": getattr(result, "text", "")}
    raw_segments = data.get("segments") or []
    segments = [
        {"start": round(float(s["start"]), 2), "end": round(float(s["end"]), 2),
         "text": str(s["text"]).strip()}
        for s in raw_segments if isinstance(s, dict) and s.get("start") is not None
    ]
    if not segments and raw_segments:  # objects instead of dicts
        segments = [
            {"start": round(float(getattr(s, "start")), 2),
             "end": round(float(getattr(s, "end")), 2),
             "text": str(getattr(s, "text", "")).strip()}
            for s in raw_segments if getattr(s, "start", None) is not None
        ]
    detected = getattr(result, "language", None) or language or "auto"
    duration = data.get("duration") or getattr(result, "duration", None) or duration_hint
    if duration is None and segments:
        duration = segments[-1]["end"]
    _record_cost(float(duration) if duration else None, post_id, job_id)
    return {"text": result.text, "language": detected,
            "engine": TRANSCRIBE_MODEL, "segments": segments}


# ---------- YouTube subtitles → transcript (free, no OpenAI call) ----------

_SRT_TS = re.compile(
    r"(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*"
    r"(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})")


def _ts_seconds(*parts: str) -> float:
    h, m, s, ms = int(parts[0]), int(parts[1]), int(parts[2]), int(parts[3])
    return h * 3600 + m * 60 + s + ms / 1000.0


def srt_to_transcript(srt: str, language: str | None = None) -> dict | None:
    """Parse an SRT body into the transcript shape {text, language, engine,
    segments}. Returns None when nothing parses."""
    segments: list[dict] = []
    lines: list[str] = []
    for block in re.split(r"\r?\n\s*\r?\n", srt.strip()):
        m = _SRT_TS.search(block)
        if not m:
            continue
        start = _ts_seconds(*m.group(1, 2, 3, 4))
        end = _ts_seconds(*m.group(5, 6, 7, 8))
        cue = " ".join(l.strip() for l in block[m.end():].splitlines()
                       if l.strip() and not l.strip().isdigit())
        # YouTube auto-captions may carry inline timestamps/XML tags
        cue = re.sub(r"<[^>]+>", "", cue)
        cue = re.sub(r"\[\d{2}:\d{2}:\d{2}[.,]\d{3}\]", "", cue).strip()
        if cue:
            segments.append({"start": round(start, 2), "end": round(end, 2),
                             "text": cue})
            lines.append(cue)
    if not lines:
        return None
    return {"text": " ".join(lines), "language": language or "auto",
            "engine": "youtube-subtitles", "segments": segments}


def best_subtitle_tracks(subtitles, language: str | None = None) -> dict | None:
    """Pick a subtitle track from the actor's `subtitles` field and convert it.

    Actor shape: [{srtUrl, type: 'auto_generated'|'user', language, srt}]
    Prefer manual captions over auto-generated, then match `language`."""
    if not isinstance(subtitles, list):
        return None
    tracks = [s for s in subtitles if isinstance(s, dict) and s.get("srt")]
    if not tracks:
        return None

    def score(s: dict) -> tuple:
        return (
            s.get("type") != "auto_generated",          # manual first
            bool(language) and s.get("language") == language,
        )

    track = sorted(tracks, key=score, reverse=True)[0]
    return srt_to_transcript(track["srt"], track.get("language") or language)
