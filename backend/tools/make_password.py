r"""Generate APP_PASSWORD_HASH for the login gate.

Run from backend/:  .venv\Scripts\python.exe tools\make_password.py
Prints the env var line — paste it into Railway Variables (or local .env).
The password itself is never stored; only the PBKDF2 hash travels.
"""
import getpass
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))  # backend/
from app.auth import hash_password  # noqa: E402


def main() -> None:
    pw = getpass.getpass("Password para el login: ")
    if len(pw) < 8:
        print("Usa al menos 8 caracteres.")
        sys.exit(1)
    if getpass.getpass("Repite: ") != pw:
        print("No coinciden.")
        sys.exit(1)
    print("\n=== Railway Variables ===")
    print(f"APP_PASSWORD_HASH={hash_password(pw)}")


if __name__ == "__main__":
    main()
