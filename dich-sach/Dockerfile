# Stage 1: Build compiled production bundles (no raw TS/TSX/PY shipped in runtime)
FROM node:22-slim AS builder

RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /build

COPY package.json package-lock.json* ./
RUN npm install --no-audit --no-fund

COPY . .
RUN npm run build \
    && python3 -m compileall -b scripts/pymupdf_worker.py

# Stage 2: Hardened read-only runtime image
FROM node:22-slim AS runtime

RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    python3-venv \
    python3-pip \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt ./
RUN python3 -m venv /opt/venv \
    && /opt/venv/bin/pip install --no-cache-dir --upgrade pip \
    && /opt/venv/bin/pip install --no-cache-dir -r requirements.txt

COPY package.json package-lock.json* ./
RUN npm install --omit=dev --no-audit --no-fund

# Copy ONLY compiled artifacts + fonts (zero .ts, .tsx, .py, or .map source files)
COPY --from=builder /build/dist ./dist
COPY --from=builder /build/dist-server ./dist-server
COPY --from=builder /build/scripts/pymupdf_worker.pyc ./scripts/pymupdf_worker.pyc
COPY --from=builder /build/fonts ./fonts

# Lock all application files as read-only and run under unprivileged user
RUN groupadd -r appgroup && useradd -r -g appgroup -d /app appuser \
    && mkdir -p /app/sessions/_tmp_uploads \
    && chown -R root:root /app \
    && chmod -R a-w /app \
    && chown -R appuser:appgroup /app/sessions \
    && chmod -R u+rwx /app/sessions

USER appuser

ENV NODE_ENV=production
ENV PORT=3000
ENV MEDBOOK_PYTHON=/opt/venv/bin/python

EXPOSE 3000

CMD ["node", "dist-server/server.mjs"]
