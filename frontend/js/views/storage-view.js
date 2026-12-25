// Storage Pillar — Segmented quadrilateral capacity telemetry,
// 3-adapter switcher (Local Vault / Self-Host Rust / Google Drive),
// AES-256-GCM zero-knowledge Vault Lock, orphan cleanup, and .obvault export/import.

import { createIcon } from "../icons.js";
import { downloadBlob, el, formatBytes, iconBtn, showToast, svgProgressBar } from "../dom.js";

export function renderStorageView(container, ctx) {
  const sm = ctx.storage;
  const fallbackQuota =
    sm.activeKind === "drive" ? sm.drive.quotaBytes : sm.local.quotaBytes;
  const stats = ctx.storageStats || {
    used_bytes: 0,
    quota_bytes: fallbackQuota,
    percent: 0,
    status: "normal",
    asset_count: 0,
    orphan_blob_count: 0,
    orphan_bytes: 0,
    by_category: [],
    by_project: [],
  };

  const backendTag =
    sm.activeKind === "drive" ? "DRIVE" : sm.activeKind === "rust" ? "RUST" : "LOCAL";
  const driveNeedsReconnect = sm.activeKind === "drive" && !sm.drive.isConnected();

  // 1. Segmented Capacity Bar Card (CSP-safe SVG rects)
  const capSegments = (stats.by_category || [])
    .filter((c) => c.kind !== "link" && c.bytes > 0)
    .map((c) => ({
      kind: c.kind,
      pct: stats.quota_bytes > 0 ? Math.max(1.0, (c.bytes / stats.quota_bytes) * 100) : 0,
      title: `${c.kind.toUpperCase()}: ${formatBytes(c.bytes)}`,
    }));

  const capCard = el("section", { class: "q-card active-edge" }, [
    el("div", { class: "q-card-head" }, [
      el("div", { class: "q-card-head-left" }, [
        createIcon("storage", 14),
        el("span", { class: "q-card-title" }, `CAPACITY · ${backendTag}`),
      ]),
      el("div", { class: "q-row-flex w-auto flex-wrap" }, [
        el(
          "span",
          { class: `q-badge${stats.status !== "normal" ? " signal" : " active"}` },
          `${formatBytes(stats.used_bytes)} / ${formatBytes(stats.quota_bytes)}`
        ),
        el(
          "span",
          { class: `q-badge${stats.status === "critical" ? " signal" : ""}` },
          `${stats.percent}%`
        ),
        iconBtn("refresh", "Refresh telemetry", () => ctx.reloadStorageAndRender(), { size: 13 }),
      ]),
    ]),
    el("div", { class: "q-card-body" }, [
      driveNeedsReconnect
        ? el("div", { class: "q-row-flex justify-between flex-wrap" }, [
            el("span", { class: "mono text-11 ink-signal" }, "DRIVE SESSION EXPIRED — RECONNECT TO SYNC"),
            el(
              "button",
              {
                type: "button",
                class: "q-btn primary",
                onClick: async () => {
                  try {
                    await sm.drive.connect();
                    showToast("cloud", "Google Drive connected");
                    await ctx.reloadAllAndRender();
                  } catch (err) {
                    showToast("alert", err.message, "signal");
                  }
                },
              },
              [createIcon("cloud", 14), "RECONNECT DRIVE"]
            ),
          ])
        : null,
      svgProgressBar(capSegments, false, stats.percent),
      el("div", { class: "q-row-flex justify-between flex-wrap" }, [
        el("div", { class: "q-row-flex w-auto flex-wrap" }, [
          ...(stats.by_category || []).map((c) =>
            el("span", { class: "q-badge" }, `${c.kind.toUpperCase()} ${c.count}`)
          ),
          sm.activeKind === "drive" && stats.drive_total_usage_bytes != null
            ? el(
                "span",
                { class: "q-badge active" },
                `DRIVE USED ${formatBytes(stats.drive_total_usage_bytes)} / ${formatBytes(stats.quota_bytes)}`
              )
            : null,
        ]),
        el("div", { class: "q-row-flex w-auto" }, [
          el(
            "button",
            {
              type: "button",
              class: `q-btn${stats.orphan_blob_count > 0 ? " danger" : ""}`,
              onClick: async () => {
                try {
                  const res = await sm.cleanupOrphans();
                  showToast("clean", `Removed ${res.removed_count}`);
                  await ctx.reloadStorageAndRender();
                } catch (err) {
                  showToast("alert", err.message, "signal");
                }
              },
            },
            [createIcon("clean", 14), `GC ${stats.orphan_blob_count}`]
          ),
        ]),
      ]),
    ]),
  ]);

  // 2. Pluggable Storage Adapter Switcher (3 sharp cards)
  const adapters = [
    { kind: "local", icon: "device", title: "LOCAL", sub: "IndexedDB" },
    { kind: "rust", icon: "server", title: "RUST", sub: "Axum + SQLite" },
    { kind: "drive", icon: "cloud", title: "DRIVE", sub: "drive.file" },
  ];

  const adapterGrid = el(
    "div",
    { class: "q-grid-3" },
    adapters.map((a) => {
      const selected = sm.activeKind === a.kind;
      const connectedBadge =
        a.kind === "local"
          ? el("span", { class: `q-badge${selected ? " signal" : ""}` }, "ON")
          : a.kind === "rust"
          ? el(
              "span",
              { class: `q-badge${selected ? " signal" : ""}` },
              sm.activeKind === "rust" ? "LINKED" : "OFF"
            )
          : el(
              "span",
              { class: `q-badge${sm.drive.isConnected() ? " signal" : ""}` },
              sm.drive.isConnected() ? "LINKED" : selected ? "RE-AUTH" : "OFF"
            );

      return el(
        "button",
        {
          type: "button",
          class: `q-card adapter-card ta-left p-0${selected ? " selected" : ""}`,
          onClick: () => {
            ctx.storageUi.panel = a.kind;
            if (a.kind === "local" && sm.activeKind !== "local") {
              sm.setMode("local");
              ctx.reloadAllAndRender();
              return;
            }
            ctx.render();
          },
        },
        [
          el("div", { class: "q-card-head" }, [
            el("div", { class: "q-card-head-left" }, [
              createIcon(a.icon, 14),
              el("span", { class: "q-card-title" }, a.title),
            ]),
            connectedBadge,
          ]),
          el("div", { class: "q-card-body" }, [
            el("span", { class: "mono text-11 ink-sec" }, a.sub),
          ]),
        ]
      );
    })
  );

  // Active adapter configuration panel
  const panelKind = ctx.storageUi.panel || sm.activeKind;
  let adapterPanel = null;
  if (panelKind === "local") {
    adapterPanel = buildLocalConfigPanel(ctx);
  } else if (panelKind === "rust") {
    adapterPanel = buildRustConfigPanel(ctx);
  } else if (panelKind === "drive") {
    adapterPanel = buildDriveConfigPanel(ctx);
  }

  // 3. Breakdown Cards: By Category & By Project
  const catCard = el("section", { class: "q-card" }, [
    el("div", { class: "q-card-head" }, [
      el("div", { class: "q-card-head-left" }, [
        createIcon("grid", 14),
        el("span", { class: "q-card-title" }, "BY TYPE"),
      ]),
      el("span", { class: "q-badge" }, String(stats.asset_count)),
    ]),
    el(
      "div",
      { class: "q-card-body" },
      (stats.by_category || []).map((c) =>
        el("div", { class: "q-list-col gap-3px" }, [
          el("div", { class: "q-row-flex justify-between" }, [
            el("span", { class: "mono text-11" }, c.kind.toUpperCase()),
            el(
              "span",
              { class: "mono text-11 ink-sec" },
              c.kind === "link" ? `${c.count} URL` : `${formatBytes(c.bytes)} · ${c.percent}%`
            ),
          ]),
          svgProgressBar(
            [{ kind: c.kind === "link" ? "script" : c.kind, pct: c.kind === "link" ? 0 : c.percent }],
            true
          ),
        ])
      )
    ),
  ]);

  const projCard = el("section", { class: "q-card" }, [
    el("div", { class: "q-card-head" }, [
      el("div", { class: "q-card-head-left" }, [
        createIcon("plan", 14),
        el("span", { class: "q-card-title" }, "BY VIDEO"),
      ]),
      el("span", { class: "q-badge" }, String((stats.by_project || []).length)),
    ]),
    el(
      "div",
      { class: "q-card-body" },
      (stats.by_project || []).length === 0
        ? el("span", { class: "mono ink-muted" }, "0 projects")
        : (stats.by_project || []).map((p) =>
            el("div", { class: "q-list-col gap-3px" }, [
              el("div", { class: "q-row-flex justify-between" }, [
                el("span", { class: "truncate flex-1 text-12" }, p.title),
                el("span", { class: "mono text-11 ink-sec" }, formatBytes(p.bytes)),
              ]),
              svgProgressBar([{ kind: "thumb", pct: p.percent }], true),
            ])
          )
    ),
  ]);

  // 4. Security (AES-256-GCM Vault Lock), .obvault Export/Import & PWA Install Cards
  const vaultCard = buildVaultSecurityCard(ctx);
  const archiveCard = buildArchiveCard(ctx);
  const pwaCard = buildPwaInstallCard(ctx);

  container.appendChild(capCard);
  container.appendChild(adapterGrid);
  if (adapterPanel) container.appendChild(adapterPanel);
  container.appendChild(el("div", { class: "q-grid-2" }, [catCard, projCard]));
  container.appendChild(el("div", { class: "q-grid-2" }, [vaultCard, archiveCard]));
  container.appendChild(pwaCard);
}

function buildLocalConfigPanel(ctx) {
  const sm = ctx.storage;
  const activeMode = sm.getLocalQuotaMode();
  const options = [
    { id: "512m", label: "512M" },
    { id: "2g", label: "2G" },
    { id: "5g", label: "5G" },
    { id: "10g", label: "10G" },
    { id: "auto", label: "AUTO" },
  ];

  const segGroup = el(
    "div",
    { class: "q-seg-group", role: "group", "aria-label": "Local Vault soft quota" },
    options.map((opt) =>
      el(
        "button",
        {
          type: "button",
          class: `q-seg-btn${activeMode === opt.id ? " active" : ""}`,
          onClick: async () => {
            await sm.setLocalQuotaMode(opt.id);
            showToast("storage", `Local cap: ${opt.label}`);
            await ctx.reloadStorageAndRender();
          },
        },
        opt.label
      )
    )
  );

  return el("section", { class: "q-card" }, [
    el("div", { class: "q-card-head" }, [
      el("div", { class: "q-card-head-left" }, [
        createIcon("device", 14),
        el("span", { class: "q-card-title" }, "LOCAL VAULT CAP"),
      ]),
      el("span", { class: "q-badge" }, activeMode.toUpperCase()),
    ]),
    el("div", { class: "q-card-body" }, [
      el("div", { class: "q-row-flex justify-between flex-wrap" }, [
        segGroup,
        el(
          "span",
          { class: "mono text-10 ink-muted" },
          "Soft indicator only · Drive uses real account limit"
        ),
      ]),
    ]),
  ]);
}

function buildRustConfigPanel(ctx) {
  const sm = ctx.storage;
  const urlInput = el("input", {
    type: "url",
    class: "q-input mono",
    placeholder: sm.serverDetected ? "Same-origin Rust server active" : "https://your-server.example",
    value: sm.prefs.rustUrl || "",
    "aria-label": "Rust server URL",
  });
  const passInput = el("input", {
    type: "password",
    class: "q-input mono",
    placeholder: "Owner passphrase (min 8 chars)",
    "aria-label": "Rust server passphrase",
  });

  const connect = async () => {
    try {
      const targetUrl = sm.serverDetected && !urlInput.value.trim() ? "" : urlInput.value.trim();
      sm.setRustConfig(targetUrl, "");
      const health = await sm.rust.probeHealth();
      if (!health) {
        showToast("alert", "Server unreachable / CORS blocked", "signal");
        return;
      }
      const status = await sm.rust.authStatus();
      if (!status.authenticated) {
        if (!passInput.value) {
          showToast("alert", "Passphrase required", "signal");
          return;
        }
        if (!status.configured) {
          await sm.rust.setup(passInput.value);
        } else {
          await sm.rust.login(passInput.value);
        }
      }
      sm.setRustConfig(targetUrl, sm.rust.token);
      sm.setMode("rust");
      showToast("server", "Rust server connected");
      await ctx.reloadAllAndRender();
    } catch (err) {
      showToast("alert", err.message, "signal");
    }
  };

  return el("section", { class: "q-card" }, [
    el("div", { class: "q-card-head" }, [
      el("div", { class: "q-card-head-left" }, [
        createIcon("server", 14),
        el("span", { class: "q-card-title" }, "SELF-HOST RUST API"),
      ]),
      el("span", { class: "q-badge" }, sm.serverDetected ? "SAME ORIGIN" : "REMOTE"),
    ]),
    el("div", { class: "q-card-body" }, [
      el("div", { class: "q-grid-2" }, [urlInput, passInput]),
      el("div", { class: "q-row-flex justify-between flex-wrap" }, [
        el(
          "span",
          { class: "mono text-10 ink-muted" },
          `CORS: OBSIDIAN_ALLOWED_ORIGINS=${window.location.origin}`
        ),
        el("div", { class: "q-row-flex w-auto" }, [
          sm.activeKind === "rust"
            ? el(
                "button",
                {
                  type: "button",
                  class: "q-btn danger",
                  onClick: async () => {
                    await sm.rust.logout();
                    sm.setRustConfig(sm.prefs.rustUrl || "", "");
                    sm.setMode("local");
                    await ctx.reloadAllAndRender();
                  },
                },
                [createIcon("logout", 14), "LOGOUT"]
              )
            : null,
          el("button", { type: "button", class: "q-btn primary", onClick: connect }, [
            createIcon("check", 14),
            "CONNECT",
          ]),
        ]),
      ]),
    ]),
  ]);
}

function buildDriveConfigPanel(ctx) {
  const sm = ctx.storage;
  const mirrorStats = sm.drive.getMirrorStats();
  const mirrorText = !mirrorStats.cached
    ? "OFFLINE MIRROR EMPTY"
    : mirrorStats.pendingBlobs > 0
    ? `MIRROR CACHED · ${mirrorStats.pendingBlobs} QUEUED`
    : mirrorStats.dirty
    ? "MIRROR CACHED · QUEUED"
    : "MIRROR CACHED · CLEAN";

  const cidInput = el("input", {
    type: "text",
    class: "q-input mono",
    placeholder: "Google OAuth Client ID (stored locally only)",
    value: sm.prefs.driveClientId || "",
    "aria-label": "Google OAuth Client ID",
  });

  const connect = async () => {
    try {
      if (sm.drive.isConnected()) {
        const res = await sm.drive.syncNow();
        sm.setMode("drive");
        if (res?.offline) {
          showToast("device", "Offline — queued locally");
        } else {
          showToast("cloud", "Synced with Google Drive");
        }
        await ctx.reloadAllAndRender();
        return;
      }
      sm.setDriveClientId(cidInput.value.trim());
      await sm.drive.connect();
      sm.setMode("drive");
      showToast("cloud", "Google Drive connected");
      await ctx.reloadAllAndRender();
    } catch (err) {
      showToast("alert", err.message, "signal");
    }
  };

  return el("section", { class: "q-card" }, [
    el("div", { class: "q-card-head" }, [
      el("div", { class: "q-card-head-left" }, [
        createIcon("cloud", 14),
        el("span", { class: "q-card-title" }, "GOOGLE DRIVE · drive.file"),
      ]),
      el(
        "span",
        { class: `q-badge${mirrorStats.dirty || mirrorStats.pendingBlobs > 0 ? " signal" : ""}` },
        mirrorStats.dirty || mirrorStats.pendingBlobs > 0
          ? "QUEUED"
          : sm.drive.isConnected()
          ? "SYNCED"
          : mirrorStats.cached
          ? "CACHED"
          : "LOCAL ID"
      ),
    ]),
    el("div", { class: "q-card-body" }, [
      cidInput,
      el("div", { class: "mono text-10 ink-muted" }, [
        `Authorized JS Origin: ${window.location.origin} · Folder: ObsidianStudio`,
      ]),
      el("div", { class: "q-row-flex justify-between flex-wrap" }, [
        el("span", { class: `mono text-10${mirrorStats.dirty || mirrorStats.pendingBlobs > 0 ? " ink-signal" : " ink-sec"}` }, mirrorText),
        el("div", { class: "q-row-flex w-auto flex-wrap" }, [
          mirrorStats.cached
            ? el(
                "button",
                {
                  type: "button",
                  class: "q-btn",
                  onClick: async () => {
                    await sm.drive.clearCache();
                    showToast("clean", "Offline cache cleared");
                    await ctx.reloadAllAndRender();
                  },
                },
                [createIcon("clean", 14), "CLEAR CACHE"]
              )
            : null,
          sm.drive.isConnected()
            ? el(
                "button",
                {
                  type: "button",
                  class: "q-btn danger",
                  onClick: async () => {
                    await sm.drive.disconnect({ clearCache: true });
                    sm.setMode("local");
                    await ctx.reloadAllAndRender();
                  },
                },
                [createIcon("close", 14), "DISCONNECT"]
              )
            : null,
          el("button", { type: "button", class: "q-btn primary", onClick: connect }, [
            createIcon("cloud", 14),
            sm.drive.isConnected() ? "SYNC" : "CONNECT",
          ]),
        ]),
      ]),
    ]),
  ]);
}

function buildVaultSecurityCard(ctx) {
  const sm = ctx.storage;
  const passInput = el("input", {
    type: "password",
    class: "q-input mono",
    placeholder: sm.vaultEnabled ? "Enter passphrase to unlock..." : "New AES-256-GCM passphrase (6+ chars)",
    "aria-label": "Vault encryption passphrase",
  });

  const statusText = !sm.vaultEnabled
    ? "OFF"
    : sm.vaultLocked
    ? "LOCKED"
    : "UNLOCKED";

  return el("section", { class: "q-card" }, [
    el("div", { class: "q-card-head" }, [
      el("div", { class: "q-card-head-left" }, [
        createIcon(sm.vaultLocked ? "lock" : "shield", 14),
        el("span", { class: "q-card-title" }, "AES-256-GCM VAULT"),
      ]),
      el("span", { class: `q-badge${sm.vaultEnabled ? " signal" : ""}` }, statusText),
    ]),
    el("div", { class: "q-card-body" }, [
      !sm.vaultEnabled || sm.vaultLocked ? passInput : null,
      el("div", { class: "q-row-flex justify-end flex-wrap" }, [
        !sm.vaultEnabled
          ? el(
              "button",
              {
                type: "button",
                class: "q-btn primary",
                onClick: async () => {
                  try {
                    await sm.enableVaultEncryption(passInput.value);
                    showToast("lock", "Vault encryption enabled", "signal");
                    ctx.render();
                  } catch (err) {
                    showToast("alert", err.message, "signal");
                  }
                },
              },
              [createIcon("lock", 14), "ENABLE"]
            )
          : sm.vaultLocked
          ? el(
              "button",
              {
                type: "button",
                class: "q-btn primary",
                onClick: async () => {
                  try {
                    await sm.unlockVault(passInput.value);
                    showToast("unlock", "Vault unlocked");
                    await ctx.reloadAssetsAndRender();
                  } catch (err) {
                    showToast("alert", err.message, "signal");
                  }
                },
              },
              [createIcon("unlock", 14), "UNLOCK"]
            )
          : el("div", { class: "q-row-flex w-auto" }, [
              el(
                "button",
                {
                  type: "button",
                  class: "q-btn",
                  onClick: () => {
                    sm.lockVault();
                    ctx.clearThumbUrls();
                    showToast("lock", "Vault locked");
                    ctx.render();
                  },
                },
                [createIcon("lock", 14), "LOCK"]
              ),
              el(
                "button",
                {
                  type: "button",
                  class: "q-btn danger",
                  onClick: () => {
                    sm.disableVaultEncryption();
                    showToast("unlock", "Encryption disabled");
                    ctx.render();
                  },
                },
                [createIcon("close", 14), "DISABLE"]
              ),
            ]),
      ]),
    ]),
  ]);
}

function buildArchiveCard(ctx) {
  const sm = ctx.storage;
  const exportPass = el("input", {
    type: "password",
    class: "q-input mono",
    placeholder: "Optional .obvault passphrase",
    "aria-label": "Archive passphrase",
  });

  const fileInput = el("input", {
    type: "file",
    accept: ".obvault,.json",
    class: "hidden",
    onChange: async (e) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const res = await sm.importVaultBundle(parsed, exportPass.value);
        showToast("check", `Imported ${res.imported_projects} videos`);
        await ctx.reloadAllAndRender();
      } catch (err) {
        showToast("alert", err.message, "signal");
      }
    },
  });

  return el("section", { class: "q-card" }, [
    el("div", { class: "q-card-head" }, [
      el("div", { class: "q-card-head-left" }, [
        createIcon("download", 14),
        el("span", { class: "q-card-title" }, "ARCHIVE .OBVAULT"),
      ]),
      el("span", { class: "q-badge" }, "V1"),
    ]),
    el("div", { class: "q-card-body" }, [
      exportPass,
      fileInput,
      el("div", { class: "q-row-flex justify-end" }, [
        el(
          "button",
          {
            type: "button",
            class: "q-btn",
            onClick: () => fileInput.click(),
          },
          [createIcon("upload", 14), "IMPORT"]
        ),
        el(
          "button",
          {
            type: "button",
            class: "q-btn primary",
            onClick: async () => {
              try {
                const bundle = await sm.exportVaultBundle(exportPass.value);
                const blob = new Blob([JSON.stringify(bundle)], {
                  type: "application/json",
                });
                const stamp = new Date().toISOString().slice(0, 10);
                downloadBlob(blob, `obsidian-studio-${stamp}.obvault`);
                showToast("download", "Exported .obvault");
              } catch (err) {
                showToast("alert", err.message, "signal");
              }
            },
          },
          [createIcon("download", 14), "EXPORT"]
        ),
      ]),
    ]),
  ]);
}

function buildPwaInstallCard(ctx) {
  const isStandalone = Boolean(
    window.matchMedia?.("(display-mode: standalone)")?.matches ||
      window.navigator?.standalone === true
  );
  const badgeText = isStandalone ? "INSTALLED" : ctx.canInstall ? "READY" : "WEB";
  const badgeCls = `q-badge${isStandalone || ctx.canInstall ? " signal" : ""}`;
  const online = typeof navigator === "undefined" ? true : navigator.onLine !== false;
  const swSupported = typeof navigator !== "undefined" && "serviceWorker" in navigator;
  const subHint = isStandalone
    ? "Running as installed app · Offline shell active"
    : ctx.canInstall
    ? "Install for instant offline launch & full-screen workspace"
    : "iOS Safari: Share → Add to Home Screen · Offline cache active";

  return el("section", { class: "q-card" }, [
    el("div", { class: "q-card-head" }, [
      el("div", { class: "q-card-head-left" }, [
        createIcon("device", 14),
        el("span", { class: "q-card-title" }, "PWA · APP INSTALL"),
      ]),
      el("div", { class: "q-row-flex w-auto flex-wrap" }, [
        el(
          "span",
          { class: `q-badge${online ? "" : " signal"}` },
          online ? (swSupported ? "OFFLINE READY" : "ONLINE") : "OFFLINE"
        ),
        el("span", { class: badgeCls }, badgeText),
      ]),
    ]),
    el("div", { class: "q-card-body" }, [
      el("div", { class: "q-row-flex justify-between flex-wrap" }, [
        el("span", { class: "mono text-10 ink-sec" }, subHint),
        ctx.canInstall && !isStandalone
          ? el(
              "button",
              {
                type: "button",
                class: "q-btn primary",
                onClick: () => ctx.triggerInstall?.(),
              },
              [createIcon("download", 14), "INSTALL APP"]
            )
          : null,
      ]),
    ]),
  ]);
}
