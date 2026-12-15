# syntax=docker/dockerfile:1.7
# Above All Starter Kit — Cyber Sentinel standalone (público, Apache-2.0).
# Build a partir da raiz do starter kit:
#   docker build -f plugins/cyber-sentinel/Dockerfile -t above-all-starter-sentinel .
ARG VERSION=0.1.0
ARG REVISION=local

FROM node:24-alpine@sha256:0b019592717d952c939500c73f855a8441f7b6d0b9ad4b4cdcaf086c7de477c4 AS builder
WORKDIR /build
COPY package.json ./package.json
COPY standalone.js ./standalone.js
RUN node --check standalone.js

FROM node:24-alpine@sha256:0b019592717d952c939500c73f855a8441f7b6d0b9ad4b4cdcaf086c7de477c4 AS runtime
ARG VERSION
ARG REVISION
LABEL org.opencontainers.image.title="Above All Starter Kit Cyber Sentinel" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${REVISION}" \
      org.opencontainers.image.source="https://github.com/abellmugano/above-all-starter-kit" \
      org.opencontainers.image.licenses="Apache-2.0"
ENV NODE_ENV=production \
    CYBER_SENTINEL_BIND=0.0.0.0 \
    CYBER_SENTINEL_PORT=8092 \
    LEDGER_FILE=/app/data/cyber-sentinel-ledger.jsonl
RUN addgroup -S -g 10001 app && adduser -S -u 10001 -G app app
WORKDIR /app
COPY --from=builder --chown=app:app /build/package.json /build/standalone.js ./
RUN mkdir -p /app/data && chown -R app:app /app
USER 10001:10001
EXPOSE 8092
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8092/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "/app/standalone.js"]
