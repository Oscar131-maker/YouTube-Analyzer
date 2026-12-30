"""Login/session security for the 'single user' deploy.

- Passwords: PBKDF2-HMAC-SHA256 (stdlib, ~600k iterations). env var format:
      pbkdf2$<iterations>$<salt_b64>$<hash_b64>
  Plaintext APP_PASSWORD is accepted as a fallback but hashing is preferred —
  the hash keeps the secret out of Railway variable screenshots/logs.
- Sessions: stateless cookie token  base64url(payload).hex(hmac_sha256)
  payload = {"u": user, "exp": unix_ts, "n": nonce}
  Signed with AUTH_SECRET (or a key derived from APP_PASSWORD_HASH so
  sessions survive restarts without extra config).
- Brute force: in-memory lock — max LOGIN_MAX_ATTEMPTS failures per
  LOGIN_WINDOW seconds per IP; then 429 for the rest of the window.
"""
import base64
import hashlib
import hmac
import json
import secrets
import threading
import time

from .config import (APP_PASSWORD, APP_PASSWORD_HASH, APP_USER, AUTH_SECRET,
                     SESSION_TTL_DAYS)

COOKIE_NAME = "ia_session"
PBKDF2_ITERATIONS = 600_000
LOGIN_MAX_ATTEMPTS = 10
LOGIN_WINDOW_SECONDS = 300

_ATTEMPTS: dict[str, list[float]] = {}
_LOCK = threading.Lock()


def auth_enabled() -> bool:
    return bool(APP_USER and (APP_PASSWORD_HASH or APP_PASSWORD))


def hash_password(password: str, salt: str | None = None,
                  iterations: int = PBKDF2_ITERATIONS) -> str:
    """Return 'pbkdf2$iter$salt_b64$hash_b64' — stored in APP_PASSWORD_HASH."""
    salt_b = base64.urlsafe_b64decode(salt) if salt else secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode(), salt_b, iterations)
    return (f"pbkdf2${iterations}"
            f"${base64.urlsafe_b64encode(salt_b).decode()}"
            f"${base64.urlsafe_b64encode(dk).decode()}")


def verify_password(password: str) -> bool:
    """Constant-time check against APP_PASSWORD_HASH (or plaintext fallback)."""
    if APP_PASSWORD_HASH:
        try:
            _, it_s, salt_s, _ = APP_PASSWORD_HASH.split("$", 3)
            candidate = hash_password(password, salt_s, int(it_s))
            return hmac.compare_digest(candidate, APP_PASSWORD_HASH)
        except (ValueError, TypeError):
            return False
    if APP_PASSWORD:
        return hmac.compare_digest(password, APP_PASSWORD)
    return False


def verify_credentials(username: str, password: str) -> bool:
    return (hmac.compare_digest(username, APP_USER)
            and verify_password(password))


def _secret() -> bytes:
    key = AUTH_SECRET or hashlib.sha256(
        (APP_PASSWORD_HASH or APP_PASSWORD or APP_USER).encode()).hexdigest()
    return key.encode()


def issue_token() -> str:
    payload = {"u": APP_USER,
               "exp": int(time.time() + SESSION_TTL_DAYS * 86400),
               "n": secrets.token_urlsafe(8)}
    raw = base64.urlsafe_b64encode(
        json.dumps(payload, separators=(",", ":")).encode()).decode()
    sig = hmac.new(_secret(), raw.encode(), hashlib.sha256).hexdigest()
    return f"{raw}.{sig}"


def verify_token(token: str) -> bool:
    try:
        raw, sig = token.rsplit(".", 1)
    except ValueError:
        return False
    expected = hmac.new(_secret(), raw.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig, expected):
        return False
    try:
        payload = json.loads(base64.urlsafe_b64decode(raw))
    except (ValueError, json.JSONDecodeError):
        return False
    return (payload.get("u") == APP_USER
            and int(payload.get("exp", 0)) > int(time.time()))


def is_authenticated(request) -> bool:
    token = request.cookies.get(COOKIE_NAME, "")
    return bool(token) and verify_token(token)


def login_throttled(ip: str) -> bool:
    """True when `ip` has exceeded the failure budget inside the window."""
    now = time.time()
    with _LOCK:
        fails = [t for t in _ATTEMPTS.get(ip, []) if now - t < LOGIN_WINDOW_SECONDS]
        _ATTEMPTS[ip] = fails
        return len(fails) >= LOGIN_MAX_ATTEMPTS


def record_login_failure(ip: str) -> None:
    with _LOCK:
        _ATTEMPTS.setdefault(ip, []).append(time.time())


def reset_login_failures(ip: str) -> None:
    """Successful login clears the failure budget — a fat-fingered user
    doesn't lock themselves out after one earlier miss."""
    with _LOCK:
        _ATTEMPTS.pop(ip, None)
