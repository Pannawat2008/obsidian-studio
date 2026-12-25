// Google Drive Cloud Adapter using least-privilege OAuth 2.0 (drive.file scope).
// Loads Google Identity Services lazily ONLY when the user configures and connects Drive.
// Never stores any Client ID or token in source code.

import { base64ToBytes, bytesToBase64, sha256Hex } from "../crypto.js";
import { sanitizeFilename, validateExternalUrl } from "../validation.js";
import { uid } from "../dom.js";
import { computeStatsLocal } from "./local-vault.js";
import { mergeManifests, normalizeManifest } from "./sync-merge.js";
import {
  DriveOfflineMirror,
  queuePendingBlob,
  reconcilePendingBlobs,
} from "./offline-mirror.js";

const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const FOLDER_NAME = "ObsidianStudio";
const MANIFEST_NAME = "workspace-manifest.json";
const DEFAULT_QUOTA_BYTES = 15 * 1024 * 1024 * 1024; // 15 GB default Drive indicator
const GIS_SRC = "https://accounts.google.com/gsi/client";
const DRIVE_SESSION_KEY = "obsidian_drive_session_v1";

function isOnline() {
  return typeof navigator === "undefined" ? true : navigator.onLine !== false;
}

function isNetworkError(err) {
  return err?.name === "TypeError" || /failed to fetch|networkerror|offline/i.test(String(err?.message || ""));
}

function loadGisScript() {
  if (globalThis.google?.accounts?.oauth2) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${GIS_SRC}"]`);
    if (existing) {
      existing.addEventListener("load", () => resolve());
      existing.addEventListener("error", () => reject(new Error("Failed to load Google Identity script")));
      return;
    }
    const script = document.createElement("script");
    script.src = GIS_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Blocked or failed to load Google Identity Services"));
    document.head.appendChild(script);
  });
}

function saveDriveSession(clientId, accessToken, expiresAt) {
  try {
    sessionStorage.setItem(
      DRIVE_SESSION_KEY,
      JSON.stringify({ clientId, accessToken, expiresAt })
    );
  } catch {
    // ignore storage errors (e.g. Node tests or restricted private mode)
  }
}

function clearDriveSession() {
  try {
    sessionStorage.removeItem(DRIVE_SESSION_KEY);
  } catch {
    // ignore storage errors
  }
}

function readDriveSession() {
  try {
    const raw = sessionStorage.getItem(DRIVE_SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export class GoogleDriveAdapter {
  constructor(clientId = "") {
    this.kind = "drive";
    this.label = "Google Drive";
    this.clientId = String(clientId || "").trim();
    this.accessToken = "";
    this.tokenExpiresAt = 0;
    this.driveTotalUsageBytes = null;
    this.folderId = "";
    this.manifestFileId = "";
    this.remoteModifiedTime = "";
    this.lastSyncedAt = null;
    this.syncStatus = "idle"; // idle | syncing | synced | stale | offline | queued
    this._opQueue = Promise.resolve();
    this.manifest = normalizeManifest({});
    this.quotaBytes = DEFAULT_QUOTA_BYTES;
    this.mirror = new DriveOfflineMirror();
    this.dirty = false;
    this.pendingBlobs = [];
    this.mirrorSavedAt = null;
    this.mirrorLoaded = false;
  }

  setClientId(id) {
    this.clientId = String(id || "").trim();
  }

  isConnected() {
    return Boolean(this.accessToken && this.folderId);
  }

  isAvailableOffline() {
    return Boolean(this.isConnected() || this.mirrorLoaded);
  }

  getMirrorStats() {
    return {
      cached: this.mirrorLoaded,
      dirty: this.dirty,
      pendingBlobs: this.pendingBlobs.length,
      savedAt: this.mirrorSavedAt,
    };
  }

  async loadMirror() {
    const snap = await this.mirror.loadSnapshot();
    if (snap && snap.manifest) {
      this.manifest = normalizeManifest(snap.manifest);
      this.remoteModifiedTime = snap.remoteModifiedTime || "";
      if (snap.quotaBytes && Number(snap.quotaBytes) > 0) {
        this.quotaBytes = Number(snap.quotaBytes);
      }
      if (snap.driveTotalUsageBytes !== undefined && snap.driveTotalUsageBytes !== null) {
        this.driveTotalUsageBytes = Number(snap.driveTotalUsageBytes);
      }
      this.dirty = Boolean(snap.dirty);
      this.pendingBlobs = Array.isArray(snap.pendingBlobs) ? snap.pendingBlobs : [];
      this.mirrorSavedAt = snap.savedAt || null;
      this.mirrorLoaded = true;
      if (this.dirty || this.pendingBlobs.length > 0) {
        this.syncStatus = "queued";
      } else if (!isOnline()) {
        this.syncStatus = "offline";
      }
      return true;
    }
    return false;
  }

  async persistMirror() {
    this.mirrorSavedAt = Date.now();
    this.mirrorLoaded = true;
    await this.mirror.saveSnapshot({
      manifest: this.manifest,
      remoteModifiedTime: this.remoteModifiedTime,
      quotaBytes: this.quotaBytes,
      driveTotalUsageBytes: this.driveTotalUsageBytes,
      dirty: this.dirty,
      pendingBlobs: this.pendingBlobs,
      savedAt: this.mirrorSavedAt,
    });
  }

  async clearCache() {
    await this.mirror.clearMirror();
    this.mirrorLoaded = false;
    this.mirrorSavedAt = null;
    this.dirty = false;
    this.pendingBlobs = [];
    if (!this.isConnected()) {
      this.manifest = normalizeManifest({});
    }
  }

  enqueue(fn) {
    const run = this._opQueue.then(fn, fn);
    this._opQueue = run.catch(() => {});
    return run;
  }

  async connect() {
    if (!this.clientId) {
      throw new Error("Enter your Google OAuth Client ID first");
    }
    await loadGisScript();
    const tokenResp = await new Promise((resolve, reject) => {
      const client = globalThis.google.accounts.oauth2.initTokenClient({
        client_id: this.clientId,
        scope: DRIVE_SCOPE,
        callback: (resp) => {
          if (resp.error) {
            reject(new Error(resp.error_description || resp.error));
          } else {
            resolve(resp);
          }
        },
      });
      client.requestAccessToken({ prompt: "consent" });
    });
    const expiresSec = Math.max(60, Number(tokenResp.expires_in || 3500) - 60);
    this.accessToken = tokenResp.access_token;
    this.tokenExpiresAt = Date.now() + expiresSec * 1000;
    saveDriveSession(this.clientId, this.accessToken, this.tokenExpiresAt);
    this.syncStatus = "syncing";
    await this.ensureFolderAndManifest();
    return true;
  }

  async restoreSession() {
    const saved = readDriveSession();
    if (
      !saved ||
      !saved.accessToken ||
      saved.clientId !== this.clientId ||
      Date.now() >= Number(saved.expiresAt || 0)
    ) {
      clearDriveSession();
      this.accessToken = "";
      this.tokenExpiresAt = 0;
      this.syncStatus = "stale";
      return false;
    }

    this.accessToken = saved.accessToken;
    this.tokenExpiresAt = Number(saved.expiresAt);
    this.syncStatus = "syncing";
    try {
      await this.ensureFolderAndManifest();
      return true;
    } catch (err) {
      if (String(err?.message || "").includes("401")) {
        clearDriveSession();
        this.accessToken = "";
        this.tokenExpiresAt = 0;
      }
      this.syncStatus = "stale";
      return false;
    }
  }

  async disconnect({ clearCache = false } = {}) {
    if (this.accessToken && globalThis.google?.accounts?.oauth2?.revoke) {
      try {
        globalThis.google.accounts.oauth2.revoke(this.accessToken);
      } catch {
        // ignore revoke error
      }
    }
    clearDriveSession();
    if (clearCache) {
      await this.clearCache();
    }
    this.accessToken = "";
    this.tokenExpiresAt = 0;
    this.driveTotalUsageBytes = null;
    this.folderId = "";
    this.manifestFileId = "";
    this.remoteModifiedTime = "";
    this.lastSyncedAt = null;
    this.syncStatus = "idle";
  }

  async flushPendingBlobs() {
    if (!this.isConnected() || !isOnline() || this.pendingBlobs.length === 0) {
      return 0;
    }
    let flushed = 0;
    const stillPending = [];
    for (const sha of this.pendingBlobs) {
      if (this.manifest.blobFileIds[sha]) {
        continue;
      }
      const data = await this.mirror.getBlob(sha);
      if (!data) {
        continue;
      }
      const asset = this.manifest.assets.find((a) => a.sha256 === sha);
      try {
        await this.uploadBinaryToDrive(sha, data, asset?.mime_type || "application/octet-stream");
        flushed += 1;
      } catch (err) {
        if (isNetworkError(err) || !isOnline() || String(err?.message || "").includes("401")) {
          stillPending.push(sha);
        } else {
          stillPending.push(sha);
        }
      }
    }
    this.pendingBlobs = reconcilePendingBlobs(stillPending, this.manifest.blobFileIds);
    return flushed;
  }

  async fetchRemoteMeta() {
    const res = await this.gfetch(
      `https://www.googleapis.com/drive/v3/files/${this.manifestFileId}?fields=id,modifiedTime`
    );
    return res.json();
  }

  async fetchRemoteManifest() {
    const dl = await this.gfetch(
      `https://www.googleapis.com/drive/v3/files/${this.manifestFileId}?alt=media`
    );
    return normalizeManifest(await dl.json());
  }

  async syncNow({ silent = false, force = false } = {}) {
    if (!isOnline()) {
      this.syncStatus = this.dirty || this.pendingBlobs.length > 0 ? "queued" : "offline";
      return { synced: false, offline: true, stale: false, changed: false, remoteWins: 0 };
    }

    if (!this.accessToken || !this.manifestFileId) {
      if (silent) {
        this.syncStatus = this.dirty || this.pendingBlobs.length > 0 ? "queued" : "stale";
        return { synced: false, stale: true, changed: false, remoteWins: 0 };
      }
      await this.connect();
      return { synced: true, stale: false, changed: true, remoteWins: 0 };
    }

    return this.enqueue(async () => {
      const prevStatus = this.syncStatus;
      this.syncStatus = "syncing";
      try {
        await this.flushPendingBlobs();
        const meta = await this.fetchRemoteMeta();
        if (
          !force &&
          !this.dirty &&
          this.pendingBlobs.length === 0 &&
          this.remoteModifiedTime &&
          meta.modifiedTime === this.remoteModifiedTime
        ) {
          this.lastSyncedAt = Date.now();
          this.syncStatus = "synced";
          return { synced: true, stale: false, changed: false, remoteWins: 0 };
        }

        const remote = await this.fetchRemoteManifest();
        const merged = mergeManifests(this.manifest, remote);
        this.manifest = merged.manifest;
        this.remoteModifiedTime = meta.modifiedTime || this.remoteModifiedTime;

        if (merged.needsUpload || this.dirty) {
          await this.uploadManifestPayload(this.manifest);
        }

        this.dirty = false;
        this.pendingBlobs = reconcilePendingBlobs(this.pendingBlobs, this.manifest.blobFileIds);
        this.lastSyncedAt = Date.now();
        this.syncStatus = this.pendingBlobs.length > 0 ? "queued" : "synced";
        await this.persistMirror();
        return {
          synced: true,
          stale: false,
          changed: merged.changed,
          remoteWins: merged.remoteWins,
        };
      } catch (err) {
        if (!isOnline() || isNetworkError(err)) {
          this.syncStatus = this.dirty || this.pendingBlobs.length > 0 ? "queued" : "offline";
          return { synced: false, offline: true, stale: false, changed: false, remoteWins: 0 };
        }
        if (String(err?.message || "").includes("401")) {
          if (silent) {
            this.syncStatus = this.dirty || this.pendingBlobs.length > 0 ? "queued" : "stale";
            return { synced: false, stale: true, changed: false, remoteWins: 0 };
          }
          clearDriveSession();
          this.accessToken = "";
          this.syncStatus = "stale";
          await this.connect();
          return { synced: true, stale: false, changed: true, remoteWins: 0 };
        }
        this.syncStatus = prevStatus === "synced" ? "synced" : "stale";
        throw err;
      }
    });
  }

  async gfetch(url, opts = {}) {
    if (!this.accessToken) throw new Error("Google Drive not connected");
    const res = await fetch(url, {
      ...opts,
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        ...(opts.headers || {}),
      },
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new Error(`Drive API ${res.status}: ${txt.slice(0, 140)}`);
    }
    return res;
  }

  async ensureFolderAndManifest() {
    const q = encodeURIComponent(
      `name = '${FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
    );
    const searchRes = await this.gfetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&pageSize=5`
    );
    const searchJson = await searchRes.json();
    if (searchJson.files && searchJson.files.length > 0) {
      this.folderId = searchJson.files[0].id;
    } else {
      const createRes = await this.gfetch("https://www.googleapis.com/drive/v3/files", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: FOLDER_NAME,
          mimeType: "application/vnd.google-apps.folder",
        }),
      });
      const created = await createRes.json();
      this.folderId = created.id;
    }

    const mq = encodeURIComponent(
      `name = '${MANIFEST_NAME}' and '${this.folderId}' in parents and trashed = false`
    );
    const mRes = await this.gfetch(
      `https://www.googleapis.com/drive/v3/files?q=${mq}&fields=files(id,name,modifiedTime)&pageSize=5`
    );
    const mJson = await mRes.json();
    if (mJson.files && mJson.files.length > 0) {
      this.manifestFileId = mJson.files[0].id;
      this.remoteModifiedTime = mJson.files[0].modifiedTime || "";
      const remote = await this.fetchRemoteManifest();
      if (this.dirty || this.pendingBlobs.length > 0) {
        await this.flushPendingBlobs();
        const merged = mergeManifests(this.manifest, remote);
        this.manifest = merged.manifest;
        if (merged.needsUpload) {
          await this.uploadManifestPayload(this.manifest);
        }
      } else {
        this.manifest = remote;
      }
      this.dirty = false;
      this.pendingBlobs = reconcilePendingBlobs(this.pendingBlobs, this.manifest.blobFileIds);
      this.lastSyncedAt = Date.now();
      this.syncStatus = this.pendingBlobs.length > 0 ? "queued" : "synced";
    } else {
      if (!this.dirty && this.manifest.projects.length === 0) {
        this.manifest = normalizeManifest({});
      } else {
        await this.flushPendingBlobs();
      }
      await this.uploadManifestPayload(this.manifest);
      this.dirty = false;
      this.pendingBlobs = reconcilePendingBlobs(this.pendingBlobs, this.manifest.blobFileIds);
      this.lastSyncedAt = Date.now();
      this.syncStatus = this.pendingBlobs.length > 0 ? "queued" : "synced";
    }

    // Fetch real Drive storage quota if available
    try {
      const aboutRes = await this.gfetch(
        "https://www.googleapis.com/drive/v3/about?fields=storageQuota"
      );
      const about = await aboutRes.json();
      if (about?.storageQuota?.limit && Number(about.storageQuota.limit) > 0) {
        this.quotaBytes = Number(about.storageQuota.limit);
      }
      if (about?.storageQuota?.usage !== undefined) {
        this.driveTotalUsageBytes = Number(about.storageQuota.usage);
      }
    } catch {
      // keep default 15 GB quota indicator
    }

    await this.persistMirror();
  }

  async uploadManifestPayload(manifestObj) {
    const content = JSON.stringify(manifestObj);
    if (this.manifestFileId) {
      const res = await this.gfetch(
        `https://www.googleapis.com/upload/drive/v3/files/${this.manifestFileId}?uploadType=media&fields=id,modifiedTime`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: content,
        }
      );
      const updated = await res.json().catch(() => null);
      if (updated?.modifiedTime) {
        this.remoteModifiedTime = updated.modifiedTime;
      }
      return;
    }
    const metadata = {
      name: MANIFEST_NAME,
      mimeType: "application/json",
      parents: [this.folderId],
    };
    const boundary = "obsidian-manifest-b";
    const body = [
      `--${boundary}`,
      "Content-Type: application/json; charset=UTF-8",
      "",
      JSON.stringify(metadata),
      `--${boundary}`,
      "Content-Type: application/json",
      "",
      content,
      `--${boundary}--`,
    ].join("\r\n");
    const res = await this.gfetch(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,modifiedTime",
      {
        method: "POST",
        headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
        body,
      }
    );
    const created = await res.json();
    this.manifestFileId = created.id;
    this.remoteModifiedTime = created.modifiedTime || "";
  }

  async saveManifest() {
    return this.enqueue(async () => {
      // Always persist locally first so offline edits are durable immediately
      await this.persistMirror();

      if (!this.isConnected() || !isOnline()) {
        this.dirty = true;
        this.syncStatus = "queued";
        await this.persistMirror();
        return;
      }

      try {
        await this.flushPendingBlobs();
        if (this.manifestFileId) {
          const meta = await this.fetchRemoteMeta();
          if (
            meta?.modifiedTime &&
            this.remoteModifiedTime &&
            meta.modifiedTime !== this.remoteModifiedTime
          ) {
            const remote = await this.fetchRemoteManifest();
            const merged = mergeManifests(this.manifest, remote);
            this.manifest = merged.manifest;
          }
        }
        await this.uploadManifestPayload(this.manifest);
        this.dirty = false;
        this.pendingBlobs = reconcilePendingBlobs(this.pendingBlobs, this.manifest.blobFileIds);
        this.lastSyncedAt = Date.now();
        this.syncStatus = this.pendingBlobs.length > 0 ? "queued" : "synced";
        await this.persistMirror();
      } catch (err) {
        if (!isOnline() || isNetworkError(err)) {
          this.dirty = true;
          this.syncStatus = "queued";
          await this.persistMirror();
          return;
        }
        if (String(err?.message || "").includes("401")) {
          this.dirty = true;
          this.syncStatus = "queued";
          await this.persistMirror();
          return;
        }
        throw err;
      }
    });
  }

  async uploadBinaryToDrive(sha256, arrayBuffer, mimeType) {
    if (this.manifest.blobFileIds[sha256]) {
      return this.manifest.blobFileIds[sha256];
    }
    const metadata = {
      name: `blob-${sha256.slice(0, 16)}.bin`,
      mimeType: mimeType || "application/octet-stream",
      parents: [this.folderId],
    };
    const boundary = "obsidian-blob-b";
    const enc = new TextEncoder();
    const head = enc.encode(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${metadata.mimeType}\r\n\r\n`
    );
    const tail = enc.encode(`\r\n--${boundary}--`);
    const body = new Blob([head, arrayBuffer, tail], {
      type: `multipart/related; boundary=${boundary}`,
    });
    const res = await this.gfetch(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id",
      {
        method: "POST",
        body,
      }
    );
    const data = await res.json();
    this.manifest.blobFileIds[sha256] = data.id;
    return data.id;
  }

  async listProjects() {
    if (!this.isAvailableOffline()) return [];
    return [...(this.manifest.projects || [])].sort((a, b) =>
      String(b.updated_at || "").localeCompare(String(a.updated_at || ""))
    );
  }

  async saveProject(project) {
    const idx = this.manifest.projects.findIndex((p) => p.id === project.id);
    if (idx >= 0) this.manifest.projects[idx] = project;
    else this.manifest.projects.push(project);
    await this.saveManifest();
    return project;
  }

  async deleteProject(projectId) {
    const now = new Date().toISOString();
    this.manifest.deletedProjects ||= {};
    this.manifest.deletedAssets ||= {};
    this.manifest.deletedProjects[projectId] = now;
    for (const a of this.manifest.assets) {
      if (a.project_id === projectId) {
        this.manifest.deletedAssets[a.id] = now;
      }
    }
    this.manifest.projects = this.manifest.projects.filter((p) => p.id !== projectId);
    this.manifest.assets = this.manifest.assets.filter((a) => a.project_id !== projectId);
    await this.saveManifest();
  }

  async listAssets(projectId = null) {
    if (!this.isAvailableOffline()) return [];
    const list = projectId
      ? this.manifest.assets.filter((a) => a.project_id === projectId)
      : [...this.manifest.assets];
    return list.sort((a, b) =>
      String(b.created_at || "").localeCompare(String(a.created_at || ""))
    );
  }

  async putAssetBytes({ id, projectId, kind, name, mimeType, arrayBuffer, encrypted }) {
    const sha256 = await sha256Hex(arrayBuffer);
    await this.mirror.putBlob(sha256, arrayBuffer, mimeType || "application/octet-stream");

    if (this.isConnected() && isOnline()) {
      try {
        await this.uploadBinaryToDrive(sha256, arrayBuffer, mimeType);
      } catch (err) {
        if (!isOnline() || isNetworkError(err) || String(err?.message || "").includes("401")) {
          this.pendingBlobs = queuePendingBlob(this.pendingBlobs, sha256);
          this.dirty = true;
          this.syncStatus = "queued";
        } else {
          throw err;
        }
      }
    } else {
      this.pendingBlobs = queuePendingBlob(this.pendingBlobs, sha256);
      this.dirty = true;
      this.syncStatus = "queued";
    }

    const record = {
      id: id || uid("ast"),
      project_id: projectId,
      kind,
      name: sanitizeFilename(name),
      mime_type: mimeType || "application/octet-stream",
      size_bytes: arrayBuffer.byteLength,
      sha256,
      external_url: null,
      encrypted: Boolean(encrypted),
      created_at: new Date().toISOString(),
    };
    this.manifest.assets.push(record);
    await this.saveManifest();
    return record;
  }

  async addLinkAsset({ id, projectId, name, url }) {
    const check = validateExternalUrl(url);
    if (!check.valid) throw new Error(check.error);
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
    this.manifest.assets.push(record);
    await this.saveManifest();
    return record;
  }

  async getAssetBytes(asset) {
    const cached = await this.mirror.getBlob(asset.sha256);
    if (cached) return cached;
    const fileId = this.manifest.blobFileIds[asset.sha256];
    if (!fileId) throw new Error("Blob missing on Google Drive");
    const res = await this.gfetch(
      `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`
    );
    const buf = await res.arrayBuffer();
    await this.mirror.putBlob(asset.sha256, buf, asset.mime_type || "application/octet-stream");
    return buf;
  }

  async deleteAsset(assetId) {
    this.manifest.deletedAssets ||= {};
    this.manifest.deletedAssets[assetId] = new Date().toISOString();
    this.manifest.assets = this.manifest.assets.filter((a) => a.id !== assetId);
    await this.saveManifest();
  }

  async getStorageStats() {
    const refSet = new Set(this.manifest.assets.filter((a) => a.sha256).map((a) => a.sha256));
    const orphanCount = Object.keys(this.manifest.blobFileIds).filter((h) => !refSet.has(h)).length;
    const stats = computeStatsLocal(this.manifest.projects, this.manifest.assets, this.quotaBytes, orphanCount, 0);
    stats.drive_total_usage_bytes = this.driveTotalUsageBytes;
    return stats;
  }

  async cleanupOrphans() {
    const refSet = new Set(this.manifest.assets.filter((a) => a.sha256).map((a) => a.sha256));
    let removed = 0;
    for (const [sha, fileId] of Object.entries(this.manifest.blobFileIds)) {
      if (!refSet.has(sha)) {
        await this.gfetch(`https://www.googleapis.com/drive/v3/files/${fileId}`, {
          method: "DELETE",
        }).catch(() => {});
        delete this.manifest.blobFileIds[sha];
        removed += 1;
      }
    }
    if (removed > 0) await this.saveManifest();
    return { removed_count: removed, reclaimed_bytes: 0 };
  }

  async exportBundle() {
    const blobs = {};
    for (const [sha, fileId] of Object.entries(this.manifest.blobFileIds)) {
      try {
        const res = await this.gfetch(
          `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`
        );
        blobs[sha] = bytesToBase64(new Uint8Array(await res.arrayBuffer()));
      } catch {
        // skip unreadable blob
      }
    }
    return {
      version: 1,
      exported_at: new Date().toISOString(),
      encrypted: false,
      projects: this.manifest.projects,
      assets: this.manifest.assets,
      blobs,
    };
  }

  async importBundle(bundle) {
    const projects = Array.isArray(bundle.projects) ? bundle.projects : [];
    const assets = Array.isArray(bundle.assets) ? bundle.assets : [];
    const blobs = bundle.blobs && typeof bundle.blobs === "object" ? bundle.blobs : {};
    for (const [sha, b64] of Object.entries(blobs)) {
      if (!this.manifest.blobFileIds[sha]) {
        const bytes = base64ToBytes(b64);
        await this.uploadBinaryToDrive(sha, bytes.buffer, "application/octet-stream");
      }
    }
    this.manifest.projects = projects;
    this.manifest.assets = assets;
    await this.saveManifest();
    return {
      imported_projects: projects.length,
      imported_assets: assets.length,
      imported_blobs: Object.keys(blobs).length,
    };
  }
}
