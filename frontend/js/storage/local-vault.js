// Browser Local Vault powered by IndexedDB (offline-first on GitHub Pages).
// Supports SHA-256 deduplication, soft quota telemetry, orphan cleanup, and export/import.

import { base64ToBytes, bytesToBase64, sha256Hex } from "../crypto.js";
import { sanitizeFilename, validateExternalUrl } from "../validation.js";
import { uid } from "../dom.js";

const DB_NAME = "obsidian_studio_v1";
const DB_VERSION = 1;
const DEFAULT_QUOTA_BYTES = 512 * 1024 * 1024; // 512 MiB soft quota

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("projects")) {
        db.createObjectStore("projects", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("assets")) {
        db.createObjectStore("assets", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("blobs")) {
        db.createObjectStore("blobs", { keyPath: "sha256" });
      }
      if (!db.objectStoreNames.contains("meta")) {
        db.createObjectStore("meta", { keyPath: "key" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("IndexedDB open failed"));
  });
}

function txPromise(db, stores, mode, fn) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    let result;
    let settled = false;
    const req = fn(tx, (v) => {
      result = v;
    });
    tx.oncomplete = () => {
      if (!settled) {
        settled = true;
        resolve(result !== undefined ? result : req?.result);
      }
    };
    tx.onerror = () => {
      if (!settled) {
        settled = true;
        reject(tx.error || new Error("IndexedDB transaction failed"));
      }
    };
    tx.onabort = () => {
      if (!settled) {
        settled = true;
        reject(tx.error || new Error("IndexedDB transaction aborted"));
      }
    };
  });
}

function getAllFromStore(db, storeName) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

export class LocalVaultAdapter {
  constructor() {
    this.kind = "local";
    this.label = "Local Vault";
    this.dbPromise = null;
    this.quotaBytes = DEFAULT_QUOTA_BYTES;
  }

  setQuotaBytes(bytes) {
    const minBytes = 64 * 1024 * 1024;
    const parsed = Number(bytes);
    if (Number.isFinite(parsed) && parsed >= minBytes) {
      this.quotaBytes = Math.floor(parsed);
    }
  }

  async detectAutoQuotaBytes() {
    try {
      if (navigator?.storage?.estimate) {
        const est = await navigator.storage.estimate();
        if (est?.quota && Number(est.quota) > 0) {
          return Math.max(DEFAULT_QUOTA_BYTES, Math.floor(Number(est.quota) * 0.8));
        }
      }
    } catch {
      // fall through to 2 GiB default
    }
    return 2 * 1024 * 1024 * 1024;
  }

  async db() {
    if (!this.dbPromise) {
      this.dbPromise = openDb();
    }
    return this.dbPromise;
  }

  async listProjects() {
    const db = await this.db();
    const list = await getAllFromStore(db, "projects");
    list.sort((a, b) => String(b.updated_at || "").localeCompare(String(a.updated_at || "")));
    return list;
  }

  async saveProject(project) {
    const db = await this.db();
    await txPromise(db, ["projects"], "readwrite", (tx) => {
      tx.objectStore("projects").put(project);
    });
    return project;
  }

  async deleteProject(projectId) {
    const db = await this.db();
    const assets = await getAllFromStore(db, "assets");
    await txPromise(db, ["projects", "assets"], "readwrite", (tx) => {
      tx.objectStore("projects").delete(projectId);
      const astStore = tx.objectStore("assets");
      for (const a of assets) {
        if (a.project_id === projectId) astStore.delete(a.id);
      }
    });
  }

  async listAssets(projectId = null) {
    const db = await this.db();
    const all = await getAllFromStore(db, "assets");
    const filtered = projectId ? all.filter((a) => a.project_id === projectId) : all;
    filtered.sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
    return filtered;
  }

  async putAssetBytes({ id, projectId, kind, name, mimeType, arrayBuffer, encrypted }) {
    const db = await this.db();
    const sha256 = await sha256Hex(arrayBuffer);
    const sizeBytes = arrayBuffer.byteLength;
    const safeName = sanitizeFilename(name);

    const record = {
      id: id || uid("ast"),
      project_id: projectId,
      kind,
      name: safeName,
      mime_type: mimeType || "application/octet-stream",
      size_bytes: sizeBytes,
      sha256,
      external_url: null,
      encrypted: Boolean(encrypted),
      created_at: new Date().toISOString(),
    };

    await txPromise(db, ["blobs", "assets"], "readwrite", (tx) => {
      const blobStore = tx.objectStore("blobs");
      const getReq = blobStore.get(sha256);
      getReq.onsuccess = () => {
        if (!getReq.result) {
          blobStore.put({ sha256, data: arrayBuffer, size_bytes: sizeBytes });
        }
      };
      tx.objectStore("assets").put(record);
    });

    return record;
  }

  async addLinkAsset({ id, projectId, name, url }) {
    const check = validateExternalUrl(url);
    if (!check.valid) throw new Error(check.error);
    const db = await this.db();
    const record = {
      id: id || uid("ast"),
      project_id: projectId,
      kind: "link",
      name: sanitizeFilename(name || "external-link"),
      mime_type: "text/uri-list",
      size_bytes: 0,
      sha256: null,
      external_url: check.url,
      encrypted: false,
      created_at: new Date().toISOString(),
    };
    await txPromise(db, ["assets"], "readwrite", (tx) => {
      tx.objectStore("assets").put(record);
    });
    return record;
  }

  async getAssetBytes(asset) {
    if (!asset.sha256) throw new Error("No binary blob for link asset");
    const db = await this.db();
    const entry = await new Promise((resolve, reject) => {
      const tx = db.transaction("blobs", "readonly");
      const req = tx.objectStore("blobs").get(asset.sha256);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    if (!entry || !entry.data) throw new Error("Blob missing in local vault");
    return entry.data;
  }

  async deleteAsset(assetId) {
    const db = await this.db();
    await txPromise(db, ["assets"], "readwrite", (tx) => {
      tx.objectStore("assets").delete(assetId);
    });
  }

  async getStorageStats(projectsOverride = null) {
    const db = await this.db();
    const projects = projectsOverride || (await this.listProjects());
    const assets = await getAllFromStore(db, "assets");
    const blobs = await getAllFromStore(db, "blobs");

    const refSet = new Set(assets.filter((a) => a.sha256).map((a) => a.sha256));
    let orphanCount = 0;
    let orphanBytes = 0;
    for (const b of blobs) {
      if (!refSet.has(b.sha256)) {
        orphanCount += 1;
        orphanBytes += Number(b.size_bytes || b.data?.byteLength || 0);
      }
    }

    return computeStatsLocal(projects, assets, this.quotaBytes, orphanCount, orphanBytes);
  }

  async cleanupOrphans() {
    const db = await this.db();
    const assets = await getAllFromStore(db, "assets");
    const blobs = await getAllFromStore(db, "blobs");
    const refSet = new Set(assets.filter((a) => a.sha256).map((a) => a.sha256));
    let removedCount = 0;
    let reclaimedBytes = 0;
    await txPromise(db, ["blobs"], "readwrite", (tx) => {
      const store = tx.objectStore("blobs");
      for (const b of blobs) {
        if (!refSet.has(b.sha256)) {
          store.delete(b.sha256);
          removedCount += 1;
          reclaimedBytes += Number(b.size_bytes || b.data?.byteLength || 0);
        }
      }
    });
    return { removed_count: removedCount, reclaimed_bytes: reclaimedBytes };
  }

  async exportBundle() {
    const db = await this.db();
    const projects = await this.listProjects();
    const assets = await getAllFromStore(db, "assets");
    const blobRows = await getAllFromStore(db, "blobs");
    const blobs = {};
    for (const row of blobRows) {
      if (row.sha256 && row.data) {
        blobs[row.sha256] = bytesToBase64(new Uint8Array(row.data));
      }
    }
    return {
      version: 1,
      exported_at: new Date().toISOString(),
      encrypted: Boolean(projects.some((p) => p._enc)),
      projects,
      assets,
      blobs,
    };
  }

  async importBundle(bundle) {
    const db = await this.db();
    const projects = Array.isArray(bundle.projects) ? bundle.projects : [];
    const assets = Array.isArray(bundle.assets) ? bundle.assets : [];
    const blobs = bundle.blobs && typeof bundle.blobs === "object" ? bundle.blobs : {};

    await txPromise(db, ["projects", "assets", "blobs"], "readwrite", (tx) => {
      const pStore = tx.objectStore("projects");
      const aStore = tx.objectStore("assets");
      const bStore = tx.objectStore("blobs");
      for (const p of projects) pStore.put(p);
      for (const [sha, b64] of Object.entries(blobs)) {
        const bytes = base64ToBytes(b64);
        bStore.put({ sha256: sha, data: bytes.buffer, size_bytes: bytes.byteLength });
      }
      for (const a of assets) aStore.put(a);
    });
    return {
      imported_projects: projects.length,
      imported_assets: assets.length,
      imported_blobs: Object.keys(blobs).length,
    };
  }
}

export function computeStatsLocal(projects, assets, quotaBytes, orphanCount = 0, orphanBytes = 0) {
  const kinds = ["thumb", "video", "audio", "script", "link"];
  const catMap = Object.fromEntries(kinds.map((k) => [k, { bytes: 0, count: 0 }]));
  const projMap = new Map();
  let usedBytes = 0;

  for (const a of assets) {
    const b = a.kind === "link" ? 0 : Number(a.size_bytes || 0);
    usedBytes += b;
    const cm = catMap[a.kind] || (catMap[a.kind] = { bytes: 0, count: 0 });
    cm.bytes += b;
    cm.count += 1;

    const pm = projMap.get(a.project_id) || { bytes: 0, count: 0 };
    pm.bytes += b;
    pm.count += 1;
    projMap.set(a.project_id, pm);
  }

  const percent = quotaBytes > 0 ? Math.min(100, Math.round((usedBytes / quotaBytes) * 1000) / 10) : 0;
  const status = percent >= 95 ? "critical" : percent >= 80 ? "warn" : "normal";

  const by_category = kinds.map((kind) => {
    const { bytes, count } = catMap[kind];
    const pct = usedBytes > 0 ? Math.round((bytes / usedBytes) * 1000) / 10 : 0;
    return { kind, bytes, count, percent: pct };
  });

  const by_project = (projects || [])
    .map((p) => {
      const pm = projMap.get(p.id) || { bytes: 0, count: 0 };
      const pct = usedBytes > 0 ? Math.round((pm.bytes / usedBytes) * 1000) / 10 : 0;
      return {
        project_id: p.id,
        title: p.title || "Untitled",
        bytes: pm.bytes,
        count: pm.count,
        percent: pct,
      };
    })
    .sort((a, b) => b.bytes - a.bytes || a.title.localeCompare(b.title));

  return {
    used_bytes: usedBytes,
    quota_bytes: quotaBytes,
    percent,
    status,
    asset_count: assets.length,
    orphan_blob_count: orphanCount,
    orphan_bytes: orphanBytes,
    by_category,
    by_project,
  };
}
