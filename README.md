# Obsidian Studio

A security-hardened, Rust-based YouTube creator workspace implementing **Plan**, **File**, **Data**, and pluggable **Storage** inside a **zero-fillet quadrilateral deep obsidian** interface.

- **Live GitHub Pages App**: https://pannawat2008.github.io/obsidian-studio/
- **Architecture**: Dual-mode — runs privately offline on GitHub Pages via IndexedDB, connects to your personal **Google Drive (`drive.file`)**, or connects to the self-hosted **Rust Axum + SQLite + SHA-256 blob server**.

## Design System

- **Zero Fillet**: `border-radius: 0 !important` globally across all surfaces, controls, cards, badges, bars, and modals.
- **Deep Obsidian + Razor Crimson**: `#050507` void base, `#0A0A0E` / `#111117` surfaces, stark monochrome SVG icons (`square` caps / `miter` joins), `#E11D48` crimson strictly for active, publish, and critical quota signals.
- **Icon-First Minimal Chrome**: text is reserved for your titles, scripts, filenames, and metadata.
- **No-Overflow Responsive Rotation Matrix**: viewport-locked `100dvh × 100dvw` flex shell supporting desktop (`>= 1100px`), tablet portrait/landscape (`720–1099px`), phone portrait (`< 720px` bottom rail), and short-height phone landscape (`orientation: landscape`, `max-height: 520px` auto-flip left slim rail).

## Pillars

| Key | Pillar | Capabilities |
|---|---|---|
| `1` | **Plan** | 5-stage pipeline (`Idea → Script → Film → Edit → Publish`), target date, `16:9` / `9:16` format, priority, Hook, Script with word/runtime estimate, Shot/B-roll list, Pre-Publish checklist |
| `2` | **File** | Drag-and-drop asset vault, External `https://` URL link cards (for large 4K raw footage), category filters, SHA-256 badges, inline media preview (`16:9` / `9:16` Shorts safe-zone grid overlay, `<video>`, `<audio>`, text reader) |
| `3` | **Data** | Title (`0/100`), Visibility, Description (`0/5000`), Timestamped Chapters (`00:00` monotonic validation), Tag chips (`0/500` budget), Reference links, 1-click Copy for YouTube Studio |
| `4` | **Storage** | Segmented quadrilateral capacity bar, breakdown by file type & video, hot-switchable **Local Vault / Self-Host Rust / Google Drive**, optional AES-256-GCM Vault Lock, orphan blob GC, `.obvault` export/import |

Shortcuts: `1`–`4` pillars · `/` search videos · `N` new video · `Ctrl/Cmd+K` command bar · `L` lock vault · `Esc` close modal/drawer.

## Security Model

This public repository contains **strictly source code** — zero personal data, uploads, databases, or OAuth credentials.

- **Rust Server (`obsidian-server`)**:
  - **Argon2id** owner passphrase hashing + **HMAC-SHA256** signed tokens with constant-time verification (`subtle::ConstantTimeEq`).
  - `HttpOnly; SameSite=Strict` session cookies (same-origin) + `Authorization: Bearer` tokens (cross-origin from GitHub Pages).
  - Per-IP sliding-window login rate limiting (`429 Too Many Requests`).
  - Content-addressed blob storage (`<data_dir>/blobs/<aa>/<bb>/<sha256>`) — filenames never touch the filesystem path, eliminating path traversal by construction.
  - Magic-byte MIME verification forcing HTML/SVG/PDF to `Content-Disposition: attachment` + `X-Content-Type-Options: nosniff`.
  - Strict `Content-Security-Policy`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, and explicit `OBSIDIAN_ALLOWED_ORIGINS` CORS allowlist (never `*`).
- **Frontend SPA (`frontend/`)**:
  - Zero `innerHTML` anywhere (enforced in CI); all DOM & SVG built safely via `createElement` / `createElementNS`.
  - Optional client-side **AES-256-GCM + PBKDF2-SHA256 (310,000 iterations)** zero-knowledge encryption (`OBV1` binary format) for blobs and `.obvault` archives.

## Self-Hosting the Rust Server

### Option A: Single Rust Binary

```bash
cp .env.example .env
# Edit OBSIDIAN_PASSPHRASE or OBSIDIAN_PASSPHRASE_HASH (or set it in the browser on first visit)
cargo build --release
OBSIDIAN_DATA_DIR=./data OBSIDIAN_FRONTEND_DIR=./frontend ./target/release/obsidian-server
```

Open `http://127.0.0.1:8080`.

### Option B: Docker Compose

```bash
cp .env.example .env
docker compose up -d --build
```

### Connecting GitHub Pages to Your Rust Server

Run your Rust server behind HTTPS with:

```env
OBSIDIAN_ALLOWED_ORIGINS=https://pannawat2008.github.io
OBSIDIAN_COOKIE_SECURE=true
```

Then open **Storage (`4`) → RUST**, enter your server URL and owner passphrase, and click **CONNECT**.

## Connecting Google Drive (`drive.file` Least-Privilege Scope)

1. In Google Cloud Console, enable the **Google Drive API** on a personal project.
2. Create an **OAuth 2.0 Client ID** (type: *Web application*).
3. Add your origin (e.g. `https://pannawat2008.github.io`) under **Authorized JavaScript origins**.
4. Open **Storage (`4`) → DRIVE**, paste your Client ID (stored strictly in your browser's `localStorage` — never sent to Git), and click **CONNECT**.
5. Obsidian Studio only requests `https://www.googleapis.com/auth/drive.file`, storing data exclusively inside a dedicated `ObsidianStudio` folder in your private Drive.

## Development & Verification

```bash
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
node --test frontend/tests/frontend.test.mjs
```

## License

MIT
