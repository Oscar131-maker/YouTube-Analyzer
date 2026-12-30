# ---------- frontend build ----------
FROM node:20-alpine AS web
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json* ./
RUN npm install --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# ---------- PO token provider build ----------
# YouTube requires PO tokens for the web player client; without one the
# formats come back missing/403 on datacenter IPs. bgutil-ytdlp-pot-provider
# mints them locally. The server half is TypeScript — build it in a full
# node image (needs git for the clone), then copy only the artifacts.
# Keep BGUTIL_VERSION in sync with the pip plugin pin in requirements.txt.
FROM node:22-bookworm AS pot
ARG BGUTIL_VERSION=2.0.2
RUN git clone --single-branch --branch ${BGUTIL_VERSION} --depth 1 \
    https://github.com/Brainicism/bgutil-ytdlp-pot-provider.git /pot
WORKDIR /pot/server
RUN npm ci && npx tsc && npm prune --omit=dev

# ---------- backend runtime ----------
FROM python:3.12-slim AS app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*
# Node 22 straight from the official image — Debian's apt nodejs is too
# old for both the POT server (requires >= 22) and yt-dlp's JS challenges.
COPY --from=node:22-bookworm-slim /usr/local/bin/node /usr/local/bin/node
COPY --from=pot /pot/server /opt/bgutil/server
WORKDIR /app
COPY backend/requirements.txt backend/
RUN pip install --no-cache-dir -r backend/requirements.txt
COPY backend/ backend/
COPY --from=web /app/frontend/dist frontend/dist
WORKDIR /app/backend
# Railway sets PORT; DATA_DIR should point at a mounted volume.
# The POT server binds localhost:4416 by default — same network namespace
# as uvicorn, so the yt-dlp plugin finds it with zero configuration.
CMD ["sh", "-c", "node /opt/bgutil/server/build/main.js & uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
