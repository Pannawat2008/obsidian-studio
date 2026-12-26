// Obsidian Studio — Main Application Controller
// Dual-mode: runs privately offline on GitHub Pages OR connected to self-hosted Rust Axum server.

import { createIcon } from "./icons.js";
import { clearNode, el, iconBtn, showToast, uid } from "./dom.js";
import { StorageManager } from "./storage/adapter.js";
import { formatSyncAge } from "./storage/sync-merge.js";
import {
  SAMPLE_PROJECT_ID,
  buildSampleProject,
  buildSampleScriptFile,
  generateSampleThumbnailBlob,
} from "./sample.js";
import { renderPlanView } from "./views/plan-view.js";
import { renderFileView } from "./views/file-view.js";
import { renderDataView } from "./views/data-view.js";
import { renderStorageView } from "./views/storage-view.js";
import { openTeleprompterOverlay } from "./views/teleprompter.js";

const PILLARS = [
  { id: "plan", icon: "plan", tip: "Plan (1)" },
  { id: "file", icon: "file", tip: "File (2)" },
  { id: "data", icon: "data", tip: "Data (3)" },
  { id: "storage", icon: "storage", tip: "Storage (4)" },
];

const state = {
  pillar: "plan",
  projects: [],
  activeProjectId: null,
  assets: [],
  storageStats: null,
  searchQuery: "",
  railCollapsed: false,
  drawerOpen: false,
  saveTimer: null,
  authGate: null, // null | { configured: bool }
  thumbUrls: new Map(),
  modalCleanup: null,
  syncing: false,
  lastAutoSyncAt: 0,
  installPrompt: null,
  fileUi: { filter: "all", query: "", showLinkForm: false },
  storageUi: { panel: null },
};

const storage = new StorageManager();

function activeProject() {
  return state.projects.find((p) => p.id === state.activeProjectId) || null;
}

function revokeThumbUrl(assetId) {
  const prev = state.thumbUrls.get(assetId);
  if (prev) {
    URL.revokeObjectURL(prev);
    state.thumbUrls.delete(assetId);
  }
}

function clearThumbUrls() {
  for (const url of state.thumbUrls.values()) {
    URL.revokeObjectURL(url);
  }
  state.thumbUrls.clear();
}

async function loadThumbUrl(asset, thumbBox) {
  try {
    const blob = await storage.readAssetDecryptedBlob(asset);
    const url = URL.createObjectURL(blob);
    state.thumbUrls.set(asset.id, url);
    if (thumbBox && thumbBox.isConnected) {
      clearNode(thumbBox);
      thumbBox.appendChild(el("img", { src: url, alt: asset.name }));
      thumbBox.appendChild(
        el("div", { class: "asset-thumb-overlay" }, [
          asset.encrypted ? el("span", { class: "q-badge signal" }, [createIcon("lock", 10)]) : null,
          el("span", { class: "q-badge active" }, "THUMB"),
        ])
      );
    }
  } catch {
    // leave fallback icon if locked or unavailable
  }
}

function closeModal() {
  const root = document.getElementById("overlay-root");
  if (!root) return;
  if (state.modalCleanup) {
    try {
      state.modalCleanup();
    } catch {
      // ignore
    }
    state.modalCleanup = null;
  }
  clearNode(root);
  root.classList.remove("active");
}

function mountOverlay(node, onClose = null) {
  closeModal();
  const root = document.getElementById("overlay-root");
  if (!root || !node) return;
  state.modalCleanup = onClose;
  root.appendChild(node);
  root.classList.add("active");
}

function openTeleprompter() {
  const project = activeProject();
  if (!project) {
    showToast("alert", "Select or create a video first", "signal");
    return;
  }
  if (state.saveTimer) {
    clearTimeout(state.saveTimer);
    state.saveTimer = null;
    saveProjectNow();
  }
  openTeleprompterOverlay({ project, mountOverlay, closeModal });
}

function openModal({ title, icon = "sample", body = [], narrow = false, onClose = null }) {
  closeModal();
  const root = document.getElementById("overlay-root");
  if (!root) return;
  state.modalCleanup = onClose;

  const backdrop = el("div", {
    class: "modal-backdrop",
    onClick: (e) => {
      if (e.target === backdrop) closeModal();
    },
  });
  const box = el("div", { class: `modal-box${narrow ? " narrow" : ""}` }, [
    el("div", { class: "modal-head" }, [
      el("div", { class: "q-card-head-left" }, [
        createIcon(icon, 15),
        el("span", { class: "q-card-title" }, title),
      ]),
      iconBtn("close", "Close (Esc)", closeModal, { size: 15 }),
    ]),
    el("div", { class: "modal-body" }, body),
  ]);
  backdrop.appendChild(box);
  root.appendChild(backdrop);
  root.classList.add("active");
}

function openCommandPalette() {
  const items = [
    { icon: "plus", label: "New Video Project", key: "N", run: createNewProject },
    { icon: "sample", label: hasSample() ? "Remove Sample Project" : "Load Sample Project", key: "S", run: toggleSample },
    { icon: "plan", label: "Open Plan", key: "1", run: () => switchPillar("plan") },
    { icon: "file", label: "Open File", key: "2", run: () => switchPillar("file") },
    { icon: "data", label: "Open Data", key: "3", run: () => switchPillar("data") },
    { icon: "storage", label: "Open Storage", key: "4", run: () => switchPillar("storage") },
  ];
  if (activeProject()) {
    items.push({ icon: "prompter", label: "Open Teleprompter", key: "T", run: openTeleprompter });
  }
  if (storage.vaultEnabled && !storage.vaultLocked) {
    items.push({
      icon: "lock",
      label: "Lock Vault",
      key: "L",
      run: () => {
        storage.lockVault();
        clearThumbUrls();
        showToast("lock", "Vault locked");
        render();
      },
    });
  }

  const filterInput = el("input", {
    type: "text",
    class: "q-input mono",
    placeholder: "Command...",
    "aria-label": "Command search",
  });
  const listNode = el("div", { class: "q-list-col" });

  const paint = () => {
    clearNode(listNode);
    const q = filterInput.value.trim().toLowerCase();
    for (const item of items) {
      if (q && !item.label.toLowerCase().includes(q)) continue;
      listNode.appendChild(
        el(
          "button",
          {
            type: "button",
            class: "cmd-item",
            onClick: () => {
              closeModal();
              item.run();
            },
          },
          [
            el("div", { class: "q-row-flex w-auto" }, [
              createIcon(item.icon, 14),
              el("span", {}, item.label),
            ]),
            el("span", { class: "q-badge" }, item.key),
          ]
        )
      );
    }
  };

  filterInput.addEventListener("input", paint);
  paint();
  openModal({ title: "COMMAND", icon: "command", narrow: true, body: [filterInput, listNode] });
  setTimeout(() => filterInput.focus(), 20);
}

function hasSample() {
  return state.projects.some((p) => p.is_sample || p.id === SAMPLE_PROJECT_ID);
}

async function toggleSample() {
  if (hasSample()) {
    const sampleItems = state.projects.filter((p) => p.is_sample || p.id === SAMPLE_PROJECT_ID);
    for (const s of sampleItems) {
      await storage.deleteProject(s.id);
    }
    clearThumbUrls();
    showToast("trash", "Sample removed");
    await reloadAllAndRender();
    return;
  }

  try {
    const sample = buildSampleProject();
    await storage.saveProject(sample);

    const thumbBlob = await generateSampleThumbnailBlob();
    if (thumbBlob) {
      await storage.uploadBlob({
        id: "sample-thumb-01",
        projectId: sample.id,
        kind: "thumb",
        name: "obsidian-studio-thumb.png",
        mimeType: "image/png",
        blob: thumbBlob,
      });
    }

    const scriptBlob = buildSampleScriptFile();
    await storage.uploadBlob({
      id: "sample-script-01",
      projectId: sample.id,
      kind: "script",
      name: "episode-outline.md",
      mimeType: "text/markdown",
      blob: scriptBlob,
    });

    await storage.addLinkAsset({
      id: "sample-link-01",
      projectId: sample.id,
      name: "Raw 4K Footage (External Link)",
      url: "https://drive.google.com/",
    });

    state.activeProjectId = sample.id;
    showToast("sample", "Sample project loaded");
    await reloadAllAndRender();
  } catch (err) {
    showToast("alert", err.message, "signal");
  }
}

async function createNewProject() {
  const now = new Date().toISOString();
  const project = {
    id: uid("vid"),
    title: "Untitled Video",
    stage: "idea",
    format: "16:9",
    visibility: "private",
    target_date: null,
    priority: "normal",
    is_sample: false,
    created_at: now,
    updated_at: now,
    plan: {
      hook: "",
      script: "",
      shots: [],
      checklist: [
        { id: uid("cl"), text: "Thumbnail 1280x720", done: false },
        { id: uid("cl"), text: "Chapters & Tags", done: false },
      ],
    },
    data: {
      description: "",
      chapters: [],
      tags: [],
      references: [],
      notes: "",
    },
  };
  try {
    await storage.saveProject(project);
    state.activeProjectId = project.id;
    state.drawerOpen = false;
    state.pillar = "plan";
    showToast("plus", "Video created");
    await reloadAllAndRender();
  } catch (err) {
    showToast("alert", err.message, "signal");
  }
}

async function deleteActiveProject() {
  const p = activeProject();
  if (!p) return;
  try {
    await storage.deleteProject(p.id);
    clearThumbUrls();
    state.activeProjectId = null;
    showToast("trash", "Video deleted");
    await reloadAllAndRender();
  } catch (err) {
    showToast("alert", err.message, "signal");
  }
}

async function saveProjectNow() {
  const p = activeProject();
  if (!p) return;
  p.updated_at = new Date().toISOString();
  try {
    await storage.saveProject(p);
  } catch (err) {
    showToast("alert", err.message, "signal");
  }
}

function scheduleSave() {
  if (state.saveTimer) clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(() => {
    saveProjectNow();
  }, 380);
}

async function saveAndRender() {
  await saveProjectNow();
  render();
}

async function reloadAssetsAndRender() {
  const p = activeProject();
  if (p) {
    state.assets = await storage.listAssets(p.id).catch(() => []);
  } else {
    state.assets = [];
  }
  state.storageStats = await storage.getStorageStats(state.projects).catch(() => null);
  render();
}

async function reloadStorageAndRender() {
  state.storageStats = await storage.getStorageStats(state.projects).catch(() => null);
  render();
}

function syncBadgeInfo() {
  const info = storage.getSyncInfo();
  if (state.syncing || info.status === "syncing") {
    return { label: "SYNCING", cls: "sync-badge syncing hide-xs", tip: "Syncing..." };
  }
  if (!info.online || info.status === "offline") {
    const queued = info.dirty || info.pendingCount > 0;
    return {
      label: queued ? "OFFLINE · Q" : "OFFLINE",
      cls: `sync-badge ${queued ? "queued" : "offline"} hide-xs`,
      tip: queued
        ? `Offline — ${info.pendingCount || 1} queued change(s) in local mirror`
        : "Offline — using local mirror",
    };
  }
  if (info.status === "queued") {
    const countLabel = info.pendingCount > 0 ? ` ${info.pendingCount}` : "";
    return {
      label: `QUEUED${countLabel}`,
      cls: "sync-badge queued hide-xs",
      tip: "Local edits queued — click to sync to cloud",
    };
  }
  if (info.status === "stale") {
    return { label: "RE-AUTH", cls: "sync-badge stale hide-xs", tip: "Session expired — click to reconnect" };
  }
  const age = formatSyncAge(info.lastSyncedAt);
  if (age === "OFF") {
    return { label: "SYNC", cls: "sync-badge hide-xs", tip: "Sync now" };
  }
  return {
    label: `SYNCED ${age}`,
    cls: "sync-badge hide-xs",
    tip: `Last synced ${age === "NOW" ? "just now" : age + " ago"} — click to sync`,
  };
}

function updateSyncBadgeDom() {
  const badge = document.getElementById("top-sync-badge");
  if (!badge) return;
  const { label, cls, tip } = syncBadgeInfo();
  badge.textContent = label;
  badge.className = cls;
  badge.title = tip;
  badge.setAttribute("aria-label", tip);
}

async function triggerInstall() {
  const promptEvent = state.installPrompt;
  if (!promptEvent) return;
  try {
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    if (choice?.outcome === "accepted") {
      showToast("download", "App installing");
    }
  } catch {
    // ignore cancelled or rejected install prompt
  } finally {
    state.installPrompt = null;
    render();
  }
}

async function runSync({ silent = false } = {}) {
  if (state.syncing || state.authGate) return;
  if (storage.activeKind !== "drive" && storage.activeKind !== "rust") return;
  if (silent && storage.activeKind === "drive" && !storage.drive.isConnected()) return;

  state.syncing = true;
  state.lastAutoSyncAt = Date.now();
  updateSyncBadgeDom();

  try {
    if (state.saveTimer) {
      clearTimeout(state.saveTimer);
      state.saveTimer = null;
      await saveProjectNow();
    }
    const res = await storage.syncNow({ silent });
    if (res?.offline) {
      if (!silent) showToast("device", "Offline — queued locally");
      return;
    }
    if (res?.stale) {
      if (!silent) showToast("alert", "Reconnect in Storage → DRIVE", "signal");
      return;
    }
    if (!silent || res?.changed) {
      await reloadAllAndRender();
    }
    if (!silent) {
      showToast(
        "refresh",
        res?.remoteWins > 0 ? "Synced · merged newer updates" : "Synced"
      );
    } else if (res?.changed) {
      showToast(
        "refresh",
        res?.remoteWins > 0 ? "Pulled & merged updates" : "Pulled latest changes"
      );
    }
  } catch (err) {
    if (!silent) showToast("alert", err.message, "signal");
  } finally {
    state.syncing = false;
    updateSyncBadgeDom();
  }
}

async function reloadAllAndRender() {
  try {
    state.projects = await storage.listProjects();
    if (!state.activeProjectId || !state.projects.some((p) => p.id === state.activeProjectId)) {
      state.activeProjectId = state.projects[0]?.id || null;
    }
    const p = activeProject();
    state.assets = p ? await storage.listAssets(p.id).catch(() => []) : [];
    state.storageStats = await storage.getStorageStats(state.projects).catch(() => null);
    if (storage.activeKind === "rust") {
      storage.rustLastSyncedAt = Date.now();
    }
  } catch (err) {
    if (err.status === 401 && storage.activeKind === "rust") {
      state.authGate = { configured: true };
    } else {
      showToast("alert", err.message, "signal");
    }
  }
  render();
}

function switchPillar(id) {
  state.pillar = id;
  render();
  if (id === "storage") {
    reloadStorageAndRender();
  }
}

function renderAuthGate(shell) {
  const isSetup = !state.authGate.configured;
  const passInput = el("input", {
    type: "password",
    class: "q-input mono",
    placeholder: isSetup ? "Create owner passphrase (8+ chars)" : "Owner passphrase",
    "aria-label": "Owner passphrase",
    autofocus: true,
  });
  const errBox = el("div", { class: "mono text-11 ink-signal hidden" });

  const submit = async (e) => {
    e?.preventDefault();
    errBox.classList.add("hidden");
    try {
      if (isSetup) {
        await storage.rust.setup(passInput.value);
      } else {
        await storage.rust.login(passInput.value);
      }
      storage.setRustConfig(storage.prefs.rustUrl || "", storage.rust.token);
      state.authGate = null;
      await reloadAllAndRender();
    } catch (err) {
      errBox.textContent = err.message;
      errBox.classList.remove("hidden");
    }
  };

  const form = el("form", { class: "q-card-body", onSubmit: submit }, [
    passInput,
    errBox,
    el("button", { type: "submit", class: "q-btn primary w-full" }, [
      createIcon(isSetup ? "shield" : "unlock", 14),
      isSetup ? "INIT OWNER VAULT" : "UNLOCK SERVER",
    ]),
    el(
      "button",
      {
        type: "button",
        class: "q-btn w-full",
        onClick: () => {
          storage.setMode("local");
          state.authGate = null;
          reloadAllAndRender();
        },
      },
      [createIcon("device", 14), "USE LOCAL VAULT"]
    ),
  ]);

  shell.appendChild(
    el("div", { class: "modal-backdrop modal-fixed" }, [
      el("div", { class: "modal-box narrow" }, [
        el("div", { class: "modal-head" }, [
          el("div", { class: "q-card-head-left" }, [
            createIcon("lock", 15),
            el("span", { class: "q-card-title" }, isSetup ? "OBSIDIAN SETUP" : "OBSIDIAN AUTH"),
          ]),
          el("span", { class: "q-badge signal" }, "RUST"),
        ]),
        form,
      ]),
    ])
  );
  setTimeout(() => passInput.focus(), 30);
}

function render() {
  const shell = document.getElementById("app-shell");
  if (!shell) return;
  clearNode(shell);

  if (state.authGate) {
    renderAuthGate(shell);
    return;
  }

  const project = activeProject();

  // 1. Primary Pillar Icon Rail
  const brandMark = el("img", {
    src: "./assets/icon.svg",
    alt: "Obsidian Studio",
    class: "rail-brand-mark",
  });

  const pillarButtons = PILLARS.map((p) => {
    const active = state.pillar === p.id;
    const cls = ["rail-btn"];
    if (active) cls.push("active");
    if (p.id === "storage" && state.storageStats?.status === "critical") cls.push("signal-dot");
    return el(
      "button",
      {
        type: "button",
        class: cls.join(" "),
        title: p.tip,
        "aria-label": p.tip,
        "aria-current": active ? "page" : undefined,
        onClick: () => switchPillar(p.id),
      },
      createIcon(p.icon, 18)
    );
  });

  const railFooter = el("div", { class: "rail-group rail-footer" }, [
    el(
      "button",
      {
        type: "button",
        class: `rail-btn${storage.vaultLocked ? " signal-dot" : ""}`,
        title: storage.vaultEnabled ? "Vault Lock (L)" : "Encryption settings",
        "aria-label": "Vault security",
        onClick: () => {
          if (storage.vaultEnabled && !storage.vaultLocked) {
            storage.lockVault();
            clearThumbUrls();
            showToast("lock", "Vault locked");
            render();
          } else {
            switchPillar("storage");
          }
        },
      },
      createIcon(storage.vaultLocked ? "lock" : "shield", 16)
    ),
    el(
      "button",
      {
        type: "button",
        class: "rail-btn",
        title: "Command Bar (Ctrl+K)",
        "aria-label": "Command Bar",
        onClick: openCommandPalette,
      },
      createIcon("command", 16)
    ),
  ]);

  const pillarRail = el("nav", { class: "pillar-rail", "aria-label": "Workspace pillars" }, [
    el("div", { class: "rail-group" }, [
      el("div", { class: "rail-brand" }, brandMark),
      ...pillarButtons,
    ]),
    railFooter,
  ]);

  // 2. Project Rail / Mobile Slide-Over Drawer
  const backdrop = el("div", {
    class: `drawer-backdrop${state.drawerOpen ? " open" : ""}`,
    onClick: () => {
      state.drawerOpen = false;
      render();
    },
  });

  const projSearch = el("input", {
    id: "project-search-input",
    type: "search",
    class: "q-input search",
    placeholder: "Search videos (/)",
    value: state.searchQuery,
    "aria-label": "Search videos",
    onInput: (e) => {
      state.searchQuery = e.target.value;
      renderProjectRows(listBox);
    },
  });

  const listBox = el("div", { class: "project-rail-list" });
  renderProjectRows(listBox);

  const projectRail = el(
    "aside",
    {
      class: `project-rail${state.railCollapsed ? " collapsed" : ""}${state.drawerOpen ? " drawer-open" : ""}`,
      "aria-label": "Video projects",
    },
    [
      el("div", { class: "project-rail-head" }, [
        el("div", { class: "q-card-head-left" }, [
          el("span", { class: "q-card-title" }, "VIDEOS"),
          el("span", { class: "q-badge" }, String(state.projects.length)),
        ]),
        el("div", { class: "q-row-flex w-auto gap-2px" }, [
          iconBtn("plus", "New Video (N)", createNewProject, { size: 15 }),
          iconBtn(
            "close",
            "Close drawer",
            () => {
              state.drawerOpen = false;
              render();
            },
            { size: 14, className: "desktop-hide" }
          ),
        ]),
      ]),
      el("div", { class: "project-rail-search" }, [
        el("span", { class: "pl-8 ink-muted" }, createIcon("search", 13)),
        projSearch,
      ]),
      listBox,
    ]
  );

  // 3. Top Bar
  const topTitleRef = { node: null };
  const titleNode = project
    ? el("input", {
        type: "text",
        class: "workspace-title-input",
        value: project.title,
        maxlength: "100",
        "aria-label": "Active video title",
        onInput: (e) => {
          project.title = e.target.value;
          scheduleSave();
        },
        onBlur: () => renderProjectRows(listBox),
      })
    : el("span", { class: "q-card-title truncate" }, "OBSIDIAN STUDIO");
  topTitleRef.node = titleNode;

  const adapterIcon =
    storage.activeKind === "rust" ? "server" : storage.activeKind === "drive" ? "cloud" : "device";

  const topBar = el("header", { class: "top-bar" }, [
    el("div", { class: "top-bar-left" }, [
      iconBtn(
        "menu",
        "Toggle projects",
        () => {
          if (window.innerWidth <= 1099 || window.innerHeight <= 520) {
            state.drawerOpen = !state.drawerOpen;
          } else {
            state.railCollapsed = !state.railCollapsed;
          }
          render();
        },
        { size: 16 }
      ),
      titleNode,
    ]),
    el("div", { class: "top-bar-right" }, [
      storage.activeKind === "drive" || storage.activeKind === "rust"
        ? (() => {
            const b = syncBadgeInfo();
            return el(
              "button",
              {
                id: "top-sync-badge",
                type: "button",
                class: b.cls,
                title: b.tip,
                "aria-label": b.tip,
                onClick: () => runSync({ silent: false }),
              },
              b.label
            );
          })()
        : null,
      storage.activeKind === "drive" || storage.activeKind === "rust"
        ? iconBtn(
            "refresh",
            "Sync now",
            () => runSync({ silent: false }),
            { size: 15 }
          )
        : null,
      state.installPrompt
        ? iconBtn("download", "Install app", triggerInstall, {
            size: 15,
            className: "signal",
          })
        : null,
      iconBtn(
        adapterIcon,
        `Storage: ${storage.adapter.label}`,
        () => switchPillar("storage"),
        { size: 15, active: state.pillar === "storage" }
      ),
      iconBtn(
        "sample",
        hasSample() ? "Remove sample video" : "Load sample video",
        toggleSample,
        { size: 15, active: hasSample(), className: hasSample() ? "signal" : "" }
      ),
      iconBtn("plus", "New video (N)", createNewProject, { size: 16, bordered: true }),
      iconBtn("command", "Commands (Ctrl+K)", openCommandPalette, {
        size: 15,
        className: "hide-narrow",
      }),
      project
        ? iconBtn("trash", "Delete active video", deleteActiveProject, {
            size: 15,
            danger: true,
          })
        : null,
    ]),
  ]);

  // 4. Workspace Canvas
  const main = el("main", { class: "workspace-main" });

  const ctx = {
    project,
    assets: state.assets,
    storage,
    storageStats: state.storageStats,
    fileUi: state.fileUi,
    storageUi: state.storageUi,
    thumbUrls: state.thumbUrls,
    canInstall: Boolean(state.installPrompt),
    triggerInstall,
    render,
    saveProject: saveProjectNow,
    scheduleSave,
    saveAndRender,
    reloadAssetsAndRender,
    reloadStorageAndRender,
    reloadAllAndRender,
    openModal,
    closeModal,
    openTeleprompter,
    loadThumbUrl,
    revokeThumbUrl,
    clearThumbUrls,
    syncTopTitle: (val) => {
      if (topTitleRef.node && "value" in topTitleRef.node) {
        topTitleRef.node.value = val;
      }
    },
  };

  if (state.pillar === "storage") {
    renderStorageView(main, ctx);
  } else if (!project) {
    // Clean blank workspace empty state with 1-click Sample toggle + New Video
    main.appendChild(
      el("div", { class: "empty-state" }, [
        createIcon(state.pillar, 32),
        el("div", { class: "q-card-title" }, "EMPTY WORKSPACE"),
        el("div", { class: "empty-actions" }, [
          el("button", { type: "button", class: "q-btn primary", onClick: createNewProject }, [
            createIcon("plus", 14),
            "NEW VIDEO",
          ]),
          el("button", { type: "button", class: "q-btn", onClick: toggleSample }, [
            createIcon("sample", 14),
            "SAMPLE",
          ]),
        ]),
      ])
    );
  } else if (state.pillar === "plan") {
    renderPlanView(main, ctx);
  } else if (state.pillar === "file") {
    renderFileView(main, ctx);
  } else if (state.pillar === "data") {
    renderDataView(main, ctx);
  }

  const workspaceCol = el("div", { class: "workspace-col" }, [topBar, main]);

  shell.appendChild(pillarRail);
  shell.appendChild(backdrop);
  shell.appendChild(projectRail);
  shell.appendChild(workspaceCol);
}

function renderProjectRows(container) {
  clearNode(container);
  const q = state.searchQuery.trim().toLowerCase();
  const filtered = state.projects.filter((p) => {
    if (!q) return true;
    return String(p.title || "").toLowerCase().includes(q) || String(p.stage || "").includes(q);
  });

  if (filtered.length === 0) {
    container.appendChild(
      el("div", { class: "p-16 ta-center ink-muted" }, [
        el("span", { class: "mono text-11" }, "0 videos"),
      ])
    );
    return;
  }

  for (const p of filtered) {
    const active = p.id === state.activeProjectId;
    container.appendChild(
      el(
        "button",
        {
          type: "button",
          class: `proj-row${active ? " active" : ""}`,
          onClick: async () => {
            state.activeProjectId = p.id;
            state.drawerOpen = false;
            clearThumbUrls();
            await reloadAssetsAndRender();
          },
        },
        [
          createIcon(p.format === "9:16" ? "aspect916" : "aspect169", 14),
          el("div", { class: "proj-row-meta" }, [
            el("span", { class: "proj-row-title" }, p.title || "Untitled"),
            el("span", { class: "proj-row-sub" }, [
              p.stage.toUpperCase(),
              p.is_sample ? " · SMP" : "",
            ]),
          ]),
        ]
      )
    );
  }
}

function setupKeyboardShortcuts() {
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeModal();
      if (state.drawerOpen) {
        state.drawerOpen = false;
        render();
      }
      return;
    }

    const overlayOpen = Boolean(
      document.getElementById("overlay-root")?.classList.contains("active")
    );
    if (overlayOpen) return;

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      openCommandPalette();
      return;
    }

    const tag = (document.activeElement?.tagName || "").toLowerCase();
    const typing = tag === "input" || tag === "textarea" || tag === "select";
    if (typing || state.authGate) return;

    if (e.key === "1") switchPillar("plan");
    else if (e.key === "2") switchPillar("file");
    else if (e.key === "3") switchPillar("data");
    else if (e.key === "4") switchPillar("storage");
    else if (e.key === "/") {
      e.preventDefault();
      const s = document.getElementById("project-search-input");
      if (s) s.focus();
    } else if (e.key.toLowerCase() === "n") {
      e.preventDefault();
      createNewProject();
    } else if (e.key.toLowerCase() === "t") {
      e.preventDefault();
      openTeleprompter();
    } else if (e.key.toLowerCase() === "l" && storage.vaultEnabled) {
      storage.lockVault();
      clearThumbUrls();
      showToast("lock", "Vault locked");
      render();
    }
  });
}

function setupAutoSync() {
  const triggerSilentSync = () => {
    if (document.visibilityState !== "visible") return;
    if (Date.now() - state.lastAutoSyncAt < 15_000) return;
    const tag = (document.activeElement?.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") {
      document.activeElement.addEventListener(
        "blur",
        () => {
          if (Date.now() - state.lastAutoSyncAt >= 15_000) {
            runSync({ silent: true });
          }
        },
        { once: true }
      );
      return;
    }
    runSync({ silent: true });
  };

  document.addEventListener("visibilitychange", triggerSilentSync);
  window.addEventListener("focus", triggerSilentSync);
  setInterval(updateSyncBadgeDom, 30_000);
}

function setupPwaAndNetwork() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch(() => {});
  }

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    state.installPrompt = e;
    render();
  });

  window.addEventListener("appinstalled", () => {
    state.installPrompt = null;
    showToast("check", "App installed");
    render();
  });

  window.addEventListener("offline", () => {
    updateSyncBadgeDom();
    if (storage.activeKind === "drive") {
      showToast("device", "Offline — using local mirror");
    } else {
      showToast("device", "Offline — cached shell active");
    }
    if (state.pillar === "storage") render();
  });

  window.addEventListener("online", async () => {
    updateSyncBadgeDom();
    if (storage.activeKind === "drive" && !storage.drive.isConnected()) {
      const restored = await storage.drive.restoreSession().catch(() => false);
      updateSyncBadgeDom();
      if (restored) {
        await reloadAllAndRender();
      }
    }
    await runSync({ silent: true });
    if (state.pillar === "storage") render();
  });
}

async function boot() {
  setupKeyboardShortcuts();
  setupAutoSync();
  setupPwaAndNetwork();
  const info = await storage.init();
  state.storageUi.panel = info.mode;

  if (info.mode === "rust" && info.authStatus && !info.authStatus.authenticated) {
    state.authGate = { configured: Boolean(info.authStatus.configured) };
    render();
    return;
  }

  await reloadAllAndRender();
}

boot();
