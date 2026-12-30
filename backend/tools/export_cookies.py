"""Export YouTube cookies from a local browser into YTDLP_COOKIES_B64.

One-step helper for Railway deploys (where there is no browser):
  1. Reads YouTube/Google cookies straight from the browser profile
     using yt-dlp's own extraction (Firefox must have an active
     youtube.com session — just open youtube.com logged in first).
  2. Writes a Netscape cookies.txt filtered to YouTube/Google domains
     only — the raw jar contains every browser cookie, which must never
     leave this machine.
  3. base64-encodes it, copies it to the clipboard and saves it to
     cookies_b64.txt next to the cookies.txt.

Usage (from backend/):
    .venv\\Scripts\\python.exe tools\\export_cookies.py [browser]

browser defaults to firefox; chrome/edge also work if decryption is
available. Then paste the clipboard content as the value of the
YTDLP_COOKIES_B64 variable in Railway -> your service -> Variables.

SECURITY: both output files are as sensitive as your YouTube password.
Do NOT commit them, do not share them, delete them when done.
"""
import base64
import subprocess
import sys
from pathlib import Path

OUT_DIR = Path(__file__).resolve().parent.parent / "data"
COOKIES_TXT = OUT_DIR / "cookies_export.txt"
B64_TXT = OUT_DIR / "cookies_b64.txt"

# Domains YouTube auth actually needs. Keeping the export scoped means a
# leaked file can't hijack the user's other sites.
_KEEP_DOMAINS = ("youtube.com", "google.com", "googlevideo.com")


def extract_cookies(browser: str) -> None:
    try:
        import yt_dlp
    except ImportError:
        sys.exit("yt-dlp no está instalado en este venv.")

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    raw = OUT_DIR / "cookies_raw.txt"
    if raw.exists():
        raw.unlink()

    opts = {
        "cookiesfrombrowser": (browser,),
        "cookiefile": str(raw),   # jar is written here on close
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
        # A light extraction so YouTube refreshes/sets any missing cookies
        # into the jar before it is written.
        "extract_flat": True,
    }
    print(f"Extrayendo cookies de '{browser}'…")
    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            ydl.extract_info("https://www.youtube.com/watch?v=jNQXAC9IVRw",
                             download=False)
    except Exception as e:  # noqa: BLE001
        # Even if extraction fails (bot check is exactly why we do this),
        # the browser cookies are already in the jar and get written.
        print(f"  (aviso: la extracción de prueba falló: {str(e)[:100]})")

    if not raw.exists():
        sys.exit(
            f"No se pudieron leer cookies de '{browser}'. Comprueba que el "
            f"navegador existe y que iniciaste sesión en youtube.com.")

    # Filter the jar down to YouTube/Google domains.
    kept = ["# Netscape HTTP Cookie File"]
    total = 0
    for line in raw.read_text(encoding="utf-8", errors="replace").splitlines():
        if line.startswith("#") or not line.strip():
            continue
        domain = line.split("\t", 1)[0].lower()
        if any(d in domain for d in _KEEP_DOMAINS):
            kept.append(line)
            total += 1
    raw.unlink()
    if total < 5:
        sys.exit(
            f"Solo se encontraron {total} cookies de YouTube/Google — "
            "¿iniciaste sesión en youtube.com en ese navegador?")
    COOKIES_TXT.write_text("\n".join(kept) + "\n", encoding="utf-8")
    print(f"  {total} cookies de YouTube/Google -> {COOKIES_TXT}")


def encode_and_copy() -> str:
    b64 = base64.b64encode(COOKIES_TXT.read_bytes()).decode("ascii")
    B64_TXT.write_text(b64, encoding="ascii")
    try:
        subprocess.run(["clip"], input=b64.encode("ascii"), check=True)
        print("  base64 copiado al portapapeles")
    except (subprocess.SubprocessError, OSError):
        print(f"  (no se pudo copiar al portapapeles — usa {B64_TXT})")
    return b64


def main() -> None:
    browser = sys.argv[1] if len(sys.argv) > 1 else "firefox"
    extract_cookies(browser)
    b64 = encode_and_copy()
    print()
    print("=== ÚLTIMO PASO — en Railway ===")
    print("1. Abre tu servicio en Railway -> pestaña Variables.")
    print("2. Crea/actualiza la variable:")
    print("     nombre:  YTDLP_COOKIES_B64")
    print("     valor:   pega el portapapeles (Ctrl+V) — es una sola línea")
    print(f"     ({len(b64)} caracteres, también en {B64_TXT})")
    print("3. Railway redeploya solo al guardar la variable.")
    print()
    print("IMPORTANTE: ese texto equivale a tu sesión de YouTube —")
    print("no lo commits en git ni lo compartas. Borra cookies_export.txt")
    print("y cookies_b64.txt cuando termines si quieres.")
    print()
    print("Las cookies de YouTube duran meses, pero si algún día vuelven")
    print("los bloqueos, repite este script y actualiza la variable.")


if __name__ == "__main__":
    main()
