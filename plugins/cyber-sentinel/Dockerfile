# Cyber Sentinel standalone — rate limiting HTTP em :8092.
# Build a partir da raiz do starter kit:
#   docker build -f plugins/cyber-sentinel/Dockerfile -t above-all-cyber-sentinel .
FROM node:24-alpine
WORKDIR /app
COPY package.json /app/package.json
COPY standalone.js /app/standalone.js
RUN mkdir -p /app/data
ENV CYBER_SENTINEL_BIND=0.0.0.0
ENV CYBER_SENTINEL_PORT=8092
ENV LEDGER_FILE=/app/data/mds-provenance-ledger.jsonl
EXPOSE 8092
CMD ["node", "/app/standalone.js"]
