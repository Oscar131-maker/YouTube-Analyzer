r"""One-time Google Drive OAuth setup for the 'drive' media backend.

Creates OAuth credentials the Railway deploy uses to push media to YOUR Drive
(no google-api libraries needed — plain requests + a localhost receiver).

Prereqs (5 min, one time):
  1. Google Cloud console → create project → enable "Google Drive API".
  2. OAuth consent screen → External → add scopes 'auth/drive' (or the app
     will stay in 'testing' with 7-day tokens — publishing is NOT required).
  3. Credentials → Create OAuth client ID → type "Desktop app" → copy
     client_id + client_secret.

Run from backend/:  .venv\Scripts\python.exe tools\gdrive_setup.py
Opens the consent page in your browser; afterwards prints the env vars to set.
"""
import os
import secrets
import sys
import threading
import urllib.parse
import webbrowser
from http.server import BaseHTTPRequestHandler, HTTPServer

import requests

SCOPE = "https://www.googleapis.com/auth/drive"
PORT = 8651
REDIRECT = f"http://127.0.0.1:{PORT}"


def _wait_code(state: str) -> str:
    got: dict[str, str] = {}

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802
            q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            if q.get("state", [""])[0] != state:
                self.send_response(400); self.end_headers(); return
            got["code"] = q["code"][0]
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b"<h3>Listo - puedes cerrar esta pestana.</h3>")

        def log_message(self, *a):  # silence
            pass

    srv = HTTPServer(("127.0.0.1", PORT), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    while "code" not in got:
        threading.Event().wait(0.2)
    srv.shutdown()
    return got["code"]


def main() -> None:
    cid = csec = ""
    if len(sys.argv) > 1:
        import json
        cred = json.loads(open(sys.argv[1], encoding="utf-8").read())
        if "installed" in cred:
            cid = cred["installed"]["client_id"]
            csec = cred["installed"]["client_secret"]
        elif "web" in cred:
            print("ERROR: este JSON es de un cliente tipo 'Web application'.\n"
                  "Necesitas uno tipo 'Desktop app' (Crear credenciales → "
                  "OAuth client ID → Aplicación para ordenador).")
            sys.exit(1)
    if not cid:
        cid = input("Client ID: ").strip()
        csec = input("Client secret: ").strip()
    state = secrets.token_urlsafe(16)
    auth = (
        "https://accounts.google.com/o/oauth2/v2/auth?" +
        urllib.parse.urlencode({
            "client_id": cid, "redirect_uri": REDIRECT,
            "response_type": "code", "scope": SCOPE,
            "access_type": "offline", "prompt": "consent", "state": state}))
    webbrowser.open(auth)
    print("Autoriza en el navegador…")
    code = _wait_code(state)

    r = requests.post("https://oauth2.googleapis.com/token", data={
        "code": code, "client_id": cid, "client_secret": csec,
        "redirect_uri": REDIRECT, "grant_type": "authorization_code"},
        timeout=30)
    r.raise_for_status()
    refresh = r.json()["refresh_token"]

    access = requests.post("https://oauth2.googleapis.com/token", data={
        "client_id": cid, "client_secret": csec, "refresh_token": refresh,
        "grant_type": "refresh_token"}, timeout=30).json()["access_token"]
    h = {"Authorization": f"Bearer {access}"}

    print("\nTus carpetas de Drive (elige la de destino de la media):")
    q = ("mimeType='application/vnd.google-apps.folder' and trashed=false "
         "and 'root' in parents")
    files = requests.get("https://www.googleapis.com/drive/v3/files",
                         headers=h, params={"q": q, "fields": "files(id,name)",
                                            "pageSize": 100},
                         timeout=30).json().get("files", [])
    for f in files:
        print(f"  {f['id']}  {f['name']}")
    fid = (sys.argv[2].strip() if len(sys.argv) > 2
           else input("\nFolder ID destino (del listado o de la URL de Drive): ").strip())

    print("\n=== Pega esto en Railway Variables ===")
    print("MEDIA_BACKEND=drive")
    print("MEDIA_DIR=/tmp/media")
    print(f"GDRIVE_CLIENT_ID={cid}")
    print(f"GDRIVE_CLIENT_SECRET={csec}")
    print(f"GDRIVE_REFRESH_TOKEN={refresh}")
    print(f"GDRIVE_FOLDER_ID={fid}")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(1)
