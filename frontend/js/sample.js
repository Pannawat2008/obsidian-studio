// Clean blank startup by default — user can toggle a realistic sample YouTube project on/off.

export const SAMPLE_PROJECT_ID = "sample-obsidian-launch";

export function buildSampleProject() {
  const now = new Date().toISOString();
  const target = new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10);
  return {
    id: SAMPLE_PROJECT_ID,
    title: "Building a Zero-Fillet Obsidian Rust Workspace",
    stage: "edit",
    format: "16:9",
    visibility: "private",
    target_date: target,
    priority: "high",
    is_sample: true,
    created_at: now,
    updated_at: now,
    plan: {
      hook: "Most creator tools bury your actual video behind rounded cards and bloat. Here is a sharp, zero-fillet Rust workspace that runs offline on GitHub Pages or self-hosted in one binary.",
      script: [
        "[00:00] COLD OPEN — Show desktop, tablet, and rotated phone running the obsidian grid side by side.",
        "[00:40] ARCHITECTURE — Explain why Axum + SQLite + content-addressed SHA-256 blobs keep assets clean and deduplicated.",
        "[02:15] SECURITY — Walk through Argon2id passphrases, HMAC-SHA256 tokens, CSP headers, and optional AES-256-GCM client encryption.",
        "[04:00] WORKFLOW — Demo Plan pipeline, File 16:9/9:16 preview safe zones, Data chapters builder, and Storage capacity bars.",
        "[06:10] DEPLOY — Push pure source code to GitHub Pages, optionally point to Drive or your Rust server.",
      ].join("\n\n"),
      shots: [
        { id: "sh-1", kind: "a-cam", text: "Overhead desk shot rotating phone landscape ↔ portrait", done: true },
        { id: "sh-2", kind: "screen", text: "Terminal running cargo test --workspace", done: true },
        { id: "sh-3", kind: "b-roll", text: "Close-up of razor crimson active pipeline edge", done: false },
        { id: "sh-4", kind: "gfx", text: "Minimal diagram: Local / Rust / Drive adapter switch", done: false },
      ],
      checklist: [
        { id: "cl-1", text: "Thumbnail 1280x720 contrast verified", done: true },
        { id: "cl-2", text: "Audio normalized to -14 LUFS", done: true },
        { id: "cl-3", text: "Chapters validated starting at 00:00", done: true },
        { id: "cl-4", text: "Tags within 500-char YouTube budget", done: false },
        { id: "cl-5", text: "Pinned comment & external links tested", done: false },
      ],
    },
    data: {
      description:
        "A security-hardened, Rust-based YouTube creator workspace implementing Plan, File, Data, and pluggable Storage (Browser Vault, Self-Host Rust, Google Drive).\n\nZero fillet. Deep obsidian. Icon-first minimal UI.",
      chapters: [
        { id: "ch-1", time: "00:00", title: "Zero-Fillet Demo" },
        { id: "ch-2", time: "00:40", title: "Rust & Dual-Host Architecture" },
        { id: "ch-3", time: "02:15", title: "Defense-in-Depth Security" },
        { id: "ch-4", time: "04:00", title: "Plan, File, Data, Storage" },
      ],
      tags: ["rust", "axum", "youtube workflow", "obsidian ui", "self hosting", "creator tools"],
      references: [
        { id: "rf-1", label: "Axum Documentation", url: "https://docs.rs/axum" },
        { id: "rf-2", label: "GitHub Pages Docs", url: "https://docs.github.com/en/pages" },
      ],
      notes: "Export backup .obvault after final thumbnail revision.",
    },
  };
}

export async function generateSampleThumbnailBlob() {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  // Pure Obsidian background
  ctx.fillStyle = "#050507";
  ctx.fillRect(0, 0, 1280, 720);

  // Subtle architectural grid
  ctx.strokeStyle = "#171720";
  ctx.lineWidth = 1;
  for (let x = 0; x <= 1280; x += 80) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 720);
    ctx.stroke();
  }
  for (let y = 0; y <= 720; y += 80) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(1280, y);
    ctx.stroke();
  }

  // Outer quadrilateral frame
  ctx.strokeStyle = "#323244";
  ctx.lineWidth = 4;
  ctx.strokeRect(64, 64, 1152, 592);

  // Razor crimson structural bar
  ctx.fillStyle = "#E11D48";
  ctx.fillRect(64, 64, 22, 592);

  // Typography
  ctx.fillStyle = "#9898AC";
  ctx.font = "600 28px ui-monospace, Menlo, monospace";
  ctx.fillText("RUST // AXUM // ZERO-FILLET", 132, 230);

  ctx.fillStyle = "#F2F2F7";
  ctx.font = "700 84px ui-sans-serif, system-ui, sans-serif";
  ctx.fillText("OBSIDIAN", 132, 345);
  ctx.fillText("STUDIO", 132, 440);

  // Geometric play wedge
  ctx.fillStyle = "#E11D48";
  ctx.beginPath();
  ctx.moveTo(960, 260);
  ctx.lineTo(1110, 360);
  ctx.lineTo(960, 460);
  ctx.closePath();
  ctx.fill();

  // Bottom bar metadata blocks
  ctx.fillStyle = "#111117";
  ctx.fillRect(132, 520, 620, 56);
  ctx.strokeStyle = "#323244";
  ctx.lineWidth = 2;
  ctx.strokeRect(132, 520, 620, 56);
  ctx.fillStyle = "#F2F2F7";
  ctx.font = "600 24px ui-monospace, Menlo, monospace";
  ctx.fillText("PLAN  |  FILE  |  DATA  |  STORAGE", 162, 557);

  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), "image/png");
  });
}

export function buildSampleScriptFile() {
  const md = [
    "# Zero-Fillet Obsidian Rust Workspace",
    "",
    "## Hook",
    "Sharp geometry, minimal chrome, private storage.",
    "",
    "## Storage Adapters",
    "1. Browser Local Vault (IndexedDB)",
    "2. Self-Host Rust Server (Axum + SQLite + SHA-256 blobs)",
    "3. Google Drive Cloud (OAuth 2.0 drive.file)",
    "",
    "## Checklist",
    "- Verify 16:9 and 9:16 safe zones",
    "- Validate 00:00 chapter start",
    "- Export encrypted .obvault snapshot",
  ].join("\n");
  return new Blob([md], { type: "text/markdown;charset=utf-8" });
}
