FROM rust:1-bookworm AS builder
WORKDIR /build

COPY Cargo.toml ./
COPY crates ./crates

RUN cargo build --release --bin obsidian-server

FROM debian:bookworm-slim AS runtime
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --create-home --uid 10001 obsidian

WORKDIR /app
COPY --from=builder /build/target/release/obsidian-server /app/obsidian-server
COPY frontend /app/frontend

RUN mkdir -p /data && chown -R obsidian:obsidian /data /app
USER obsidian

ENV OBSIDIAN_BIND=0.0.0.0:8080 \
    OBSIDIAN_DATA_DIR=/data \
    OBSIDIAN_FRONTEND_DIR=/app/frontend \
    OBSIDIAN_QUOTA_MB=2048 \
    OBSIDIAN_MAX_UPLOAD_MB=250

VOLUME ["/data"]
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD curl -fsS http://127.0.0.1:8080/api/v1/health || exit 1

ENTRYPOINT ["/app/obsidian-server"]
