// File Pillar — Drag-and-drop asset vault, External URL Link cards, category filters,
// bounded quadrilateral asset tiles, and inline media preview modal (16:9 / 9:16 + safe-zone grid).

import { createIcon } from "../icons.js";
import { downloadBlob, el, formatBytes, iconBtn, showToast } from "../dom.js";
import { validateExternalUrl } from "../validation.js";

const FILTERS = [
  { id: "all", icon: "file", tip: "All" },
  { id: "thumb", icon: "image", tip: "Thumbnails" },
  { id: "video", icon: "video", tip: "Video clips" },
  { id: "audio", icon: "audio", tip: "Audio / SFX" },
  { id: "script", icon: "script", tip: "Scripts / Docs" },
  { id: "link", icon: "link", tip: "External links" },
];

function inferKindFromFile(file) {
  const type = String(file.type || "").toLowerCase();
  const name = String(file.name || "").toLowerCase();
  if (type.startsWith("image/") || /\.(png|jpe?g|webp|gif)$/.test(name)) return "thumb";
  if (type.startsWith("video/") || /\.(mp4|webm|mov|mkv)$/.test(name)) return "video";
  if (type.startsWith("audio/") || /\.(mp3|wav|ogg|flac|m4a)$/.test(name)) return "audio";
  return "script";
}

function iconForKind(kind) {
  if (kind === "thumb") return "image";
  if (kind === "video") return "video";
  if (kind === "audio") return "audio";
  if (kind === "link") return "link";
  return "script";
}

export function renderFileView(container, ctx) {
  const project = ctx.project;
  if (!project) return;

  const state = ctx.fileUi;
  const allAssets = ctx.assets || [];

  const fileInput = el("input", {
    type: "file",
    multiple: true,
    class: "hidden",
    onChange: async (e) => {
      const files = Array.from(e.target.files || []);
      e.target.value = "";
      if (files.length > 0) await handleFiles(files, ctx);
    },
  });

  // Upload Dropzone + Intake Controls
  const dropzone = el("div", { class: "dropzone" }, [
    el("div", { class: "q-row-flex w-auto" }, [
      createIcon("upload", 18),
      el("span", { class: "q-card-title" }, "DROP FILES"),
      el("span", { class: "q-badge" }, String(allAssets.length)),
    ]),
    el("div", { class: "q-row-flex w-auto" }, [
      fileInput,
      el(
        "button",
        {
          type: "button",
          class: "q-btn primary",
          onClick: () => fileInput.click(),
        },
        [createIcon("upload", 14), "UPLOAD"]
      ),
      el(
        "button",
        {
          type: "button",
          class: "q-btn",
          onClick: () => {
            state.showLinkForm = !state.showLinkForm;
            ctx.render();
          },
        },
        [createIcon("link", 14), "URL"]
      ),
    ]),
  ]);

  dropzone.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropzone.classList.add("drag-over");
  });
  dropzone.addEventListener("dragleave", () => {
    dropzone.classList.remove("drag-over");
  });
  dropzone.addEventListener("drop", async (e) => {
    e.preventDefault();
    dropzone.classList.remove("drag-over");
    const files = Array.from(e.dataTransfer?.files || []);
    if (files.length > 0) await handleFiles(files, ctx);
  });

  container.appendChild(dropzone);

  // External Raw Footage URL Link Form
  if (state.showLinkForm) {
    const nameInput = el("input", {
      type: "text",
      class: "q-input",
      placeholder: "Label (e.g. Raw 4K A-Cam Drive)",
      "aria-label": "Link label",
    });
    const urlInput = el("input", {
      type: "url",
      class: "q-input mono",
      placeholder: "https://drive.google.com/...",
      "aria-label": "External HTTPS URL",
    });
    const submitLink = async () => {
      const check = validateExternalUrl(urlInput.value);
      if (!check.valid) {
        showToast("alert", check.error, "signal");
        return;
      }
      try {
        await ctx.storage.addLinkAsset({
          projectId: project.id,
          name: nameInput.value.trim() || "External Footage",
          url: check.url,
        });
        state.showLinkForm = false;
        showToast("link", "Link added");
        await ctx.reloadAssetsAndRender();
      } catch (err) {
        showToast("alert", err.message, "signal");
      }
    };

    container.appendChild(
      el("div", { class: "q-card active-edge" }, [
        el("div", { class: "q-card-head" }, [
          el("div", { class: "q-card-head-left" }, [
            createIcon("link", 14),
            el("span", { class: "q-card-title" }, "EXTERNAL LINK"),
          ]),
          iconBtn("close", "Close", () => {
            state.showLinkForm = false;
            ctx.render();
          }, { size: 14 }),
        ]),
        el("div", { class: "q-card-body" }, [
          el("div", { class: "q-grid-2" }, [nameInput, urlInput]),
          el("div", { class: "q-row-flex justify-end" }, [
            el("button", { type: "button", class: "q-btn primary", onClick: submitLink }, [
              createIcon("check", 14),
              "SAVE",
            ]),
          ]),
        ]),
      ])
    );
  }

  // Category Filter Icon Strip
  const filterGroup = el(
    "div",
    { class: "q-seg-group", role: "group", "aria-label": "Asset filter" },
    FILTERS.map((f) => {
      const count =
        f.id === "all"
          ? allAssets.length
          : allAssets.filter((a) => a.kind === f.id).length;
      return el(
        "button",
        {
          type: "button",
          class: `q-seg-btn${state.filter === f.id ? " active" : ""}`,
          title: f.tip,
          "aria-label": f.tip,
          onClick: () => {
            state.filter = f.id;
            ctx.render();
          },
        },
        [createIcon(f.icon, 14), el("span", { class: "mono" }, String(count))]
      );
    })
  );

  const searchInput = el("input", {
    type: "search",
    class: "q-input search asset-filter-input",
    placeholder: "Filter assets...",
    value: state.query || "",
    "aria-label": "Filter assets",
    onInput: (e) => {
      state.query = e.target.value;
      ctx.render();
    },
  });

  container.appendChild(el("div", { class: "q-strip" }, [filterGroup, searchInput]));

  const q = (state.query || "").trim().toLowerCase();
  const filtered = allAssets.filter((a) => {
    if (state.filter !== "all" && a.kind !== state.filter) return false;
    if (q && !String(a.name || "").toLowerCase().includes(q)) return false;
    return true;
  });

  if (filtered.length === 0) {
    container.appendChild(
      el("div", { class: "empty-state" }, [
        createIcon("file", 28),
        el("span", { class: "q-card-title" }, allAssets.length === 0 ? "NO ASSETS" : "NO MATCHES"),
      ])
    );
    return;
  }

  // Bounded Non-Overflow Quadrilateral Asset Cards
  const grid = el("div", { class: "q-grid-assets" });
  for (const asset of filtered) {
    grid.appendChild(buildAssetCard(asset, ctx));
  }
  container.appendChild(grid);
}

async function handleFiles(files, ctx) {
  let added = 0;
  for (const file of files) {
    try {
      const kind = inferKindFromFile(file);
      await ctx.storage.uploadFile({
        projectId: ctx.project.id,
        kind,
        file,
      });
      added += 1;
    } catch (err) {
      showToast("alert", `${file.name}: ${err.message}`, "signal");
    }
  }
  if (added > 0) {
    showToast("upload", `${added} uploaded`);
    await ctx.reloadAssetsAndRender();
  }
}

function buildAssetCard(asset, ctx) {
  const thumbBox = el("div", {
    class: "asset-thumb-box",
    onClick: () => openPreview(asset, ctx),
  });

  if (asset.kind === "thumb" && !asset.external_url) {
    const cachedUrl = ctx.thumbUrls.get(asset.id);
    if (cachedUrl) {
      thumbBox.appendChild(el("img", { src: cachedUrl, alt: asset.name }));
    } else {
      thumbBox.appendChild(createIcon("image", 26));
      if (!ctx.storage.vaultLocked) {
        ctx.loadThumbUrl(asset, thumbBox);
      } else {
        thumbBox.appendChild(
          el("div", { class: "asset-thumb-overlay" }, [
            el("span", { class: "q-badge signal" }, [createIcon("lock", 11)]),
          ])
        );
      }
    }
  } else {
    thumbBox.appendChild(createIcon(iconForKind(asset.kind), 28));
  }

  thumbBox.appendChild(
    el("div", { class: "asset-thumb-overlay" }, [
      asset.encrypted ? el("span", { class: "q-badge signal" }, [createIcon("lock", 10)]) : null,
      el("span", { class: "q-badge active" }, asset.kind.toUpperCase()),
    ])
  );

  const metaBody = el("div", { class: "q-card-body gap-4px" }, [
    el("div", { class: "truncate fw-500", title: asset.name }, asset.name),
    el("div", { class: "q-row-flex justify-between" }, [
      el(
        "span",
        { class: "mono text-10 ink-muted" },
        asset.kind === "link" ? "EXT" : formatBytes(asset.size_bytes)
      ),
      asset.sha256
        ? el(
            "span",
            { class: "mono text-10 ink-muted", title: asset.sha256 },
            asset.sha256.slice(0, 8)
          )
        : el("span", { class: "mono text-10 ink-muted" }, "URL"),
    ]),
  ]);

  const actions = el("div", { class: "asset-actions" }, [
    el("div", { class: "q-row-flex w-auto gap-2px" }, [
      asset.kind === "link" && asset.external_url
        ? el(
            "a",
            {
              href: asset.external_url,
              target: "_blank",
              rel: "noopener noreferrer",
              class: "icon-btn",
              title: "Open link",
              "aria-label": "Open link",
            },
            createIcon("external", 14)
          )
        : iconBtn("eye", "Preview", () => openPreview(asset, ctx), { size: 14 }),
      asset.kind !== "link"
        ? iconBtn("download", "Download", () => downloadAsset(asset, ctx), { size: 14 })
        : null,
    ]),
    iconBtn(
      "trash",
      "Delete asset",
      async () => {
        try {
          await ctx.storage.deleteAsset(asset.id);
          ctx.revokeThumbUrl(asset.id);
          showToast("trash", "Asset removed");
          await ctx.reloadAssetsAndRender();
        } catch (err) {
          showToast("alert", err.message, "signal");
        }
      },
      { size: 14, danger: true }
    ),
  ]);

  return el("article", { class: "q-card" }, [thumbBox, metaBody, actions]);
}

async function downloadAsset(asset, ctx) {
  try {
    const blob = await ctx.storage.readAssetDecryptedBlob(asset);
    downloadBlob(blob, asset.name || "asset");
  } catch (err) {
    showToast("alert", err.message, "signal");
  }
}

async function openPreview(asset, ctx) {
  if (asset.kind === "link" && asset.external_url) {
    window.open(asset.external_url, "_blank", "noopener,noreferrer");
    return;
  }

  let blob;
  try {
    blob = await ctx.storage.readAssetDecryptedBlob(asset);
  } catch (err) {
    showToast("alert", err.message, "signal");
    return;
  }

  const objUrl = URL.createObjectURL(blob);
  const cleanup = () => URL.revokeObjectURL(objUrl);

  let aspect = ctx.project?.format === "9:16" ? "9:16" : "16:9";
  let showSafe = true;

  const isImg = blob.type.startsWith("image/") || asset.kind === "thumb";
  const isVid = blob.type.startsWith("video/") || asset.kind === "video";
  const isAud = blob.type.startsWith("audio/") || asset.kind === "audio";
  const isTxt =
    blob.type.startsWith("text/") ||
    blob.type.includes("json") ||
    /\.(md|txt|json|csv|srt|vtt)$/i.test(asset.name || "");

  const bodyChildren = [];

  if (isImg || isVid) {
    const frame = el("div", { class: `preview-frame${aspect === "9:16" ? " short" : ""}` });
    const safeOverlay = el("div", { class: `safe-zone-overlay${showSafe ? "" : " hidden"}` });
    const media = isImg
      ? el("img", { src: objUrl, alt: asset.name })
      : el("video", { src: objUrl, controls: true, preload: "metadata" });
    frame.appendChild(media);
    frame.appendChild(safeOverlay);

    const b16 = el("button", {
      type: "button",
      class: `q-seg-btn${aspect === "16:9" ? " active" : ""}`,
      onClick: () => {
        aspect = "16:9";
        frame.classList.remove("short");
        b16.classList.add("active");
        b9.classList.remove("active");
      },
    }, [createIcon("aspect169", 14), "16:9"]);

    const b9 = el("button", {
      type: "button",
      class: `q-seg-btn${aspect === "9:16" ? " active" : ""}`,
      onClick: () => {
        aspect = "9:16";
        frame.classList.add("short");
        b9.classList.add("active");
        b16.classList.remove("active");
      },
    }, [createIcon("aspect916", 14), "9:16"]);

    const bSafe = iconBtn(
      "grid",
      "Toggle safe-zone overlay",
      () => {
        showSafe = !showSafe;
        safeOverlay.classList.toggle("hidden", !showSafe);
        bSafe.classList.toggle("active", showSafe);
        bSafe.setAttribute("aria-pressed", showSafe ? "true" : "false");
      },
      { bordered: true, active: showSafe, size: 14 }
    );

    bodyChildren.push(
      el("div", { class: "q-row-flex justify-between flex-wrap" }, [
        el("div", { class: "q-seg-group" }, [b16, b9]),
        el("div", { class: "q-row-flex w-auto" }, [
          bSafe,
          iconBtn("download", "Download", () => downloadBlob(blob, asset.name), {
            bordered: true,
            size: 14,
          }),
        ]),
      ])
    );
    bodyChildren.push(el("div", { class: "preview-stage" }, frame));
  } else if (isAud) {
    bodyChildren.push(
      el("div", { class: "q-card elevated" }, [
        el("div", { class: "q-card-body" }, [
          el("audio", { src: objUrl, controls: true, class: "w-full" }),
        ]),
      ])
    );
  } else if (isTxt) {
    const text = await blob.text();
    bodyChildren.push(el("pre", { class: "preview-text" }, text.slice(0, 64000)));
  } else {
    bodyChildren.push(
      el("div", { class: "empty-state" }, [
        createIcon("file", 28),
        el("span", { class: "q-card-title" }, "BINARY ASSET"),
        el("button", { type: "button", class: "q-btn primary", onClick: () => downloadBlob(blob, asset.name) }, [
          createIcon("download", 14),
          "DOWNLOAD",
        ]),
      ])
    );
  }

  bodyChildren.push(
    el("div", { class: "q-row-flex flex-wrap gap-6px" }, [
      el("span", { class: "q-badge" }, formatBytes(asset.size_bytes)),
      el("span", { class: "q-badge" }, blob.type || asset.mime_type),
      asset.sha256 ? el("span", { class: "q-badge" }, `SHA ${asset.sha256.slice(0, 12)}`) : null,
      asset.encrypted ? el("span", { class: "q-badge signal" }, "AES-256-GCM") : null,
    ])
  );

  ctx.openModal({
    title: asset.name,
    icon: iconForKind(asset.kind),
    body: bodyChildren,
    onClose: cleanup,
  });
}
