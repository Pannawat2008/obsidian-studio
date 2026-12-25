// Unified Storage Manager supporting hot-switching between:
// 1. local  — Browser IndexedDB vault (default on GitHub Pages)
// 2. rust   — Self-Host Rust Axum server (auto-detected on same origin or remote URL)
// 3. drive  — Google Drive Cloud (OAuth 2.0 drive.file)
// Plus optional AES-256-GCM client-side encryption for zero-knowledge blobs & vault exports.

import {
  createVaultVerifier,
  decryptBlobBytes,
  decryptJson,
  encryptBlobBytes,
  encryptJson,
  isEncryptedBlobBytes,
  unlockVaultKey,
} from "../crypto.js";
import { LocalVaultAdapter } from "./local-vault.js";
import { RustApiAdapter } from "./rust-api.js";
import { GoogleDriveAdapter } from "./google-drive.js";

const PREFS_KEY = "obsidian_studio_prefs_v1";

function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function savePrefs(prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors on prefs
  }
}

export class StorageManager {
  constructor() {
    this.prefs = loadPrefs();
    this.local = new LocalVaultAdapter();
    this.rust = new RustApiAdapter(this.prefs.rustUrl || "", this.prefs.rustToken || "");
    this.drive = new GoogleDriveAdapter(this.prefs.driveClientId || "");
    this.activeKind = "local";
    this.serverDetected = false;
    this.vaultKey = null;
    this.vaultSaltB64 = null;
    this.rustLastSyncedAt = null;
  }

  get adapter() {
    if (this.activeKind === "rust") return this.rust;
    if (this.activeKind === "drive") return this.drive;
    return this.local;
  }

  get vaultEnabled() {
    return Boolean(this.prefs.vaultVerifier);
  }

  get vaultLocked() {
    return this.vaultEnabled && !this.vaultKey;
  }

  getSyncInfo() {
    const online = typeof navigator === "undefined" ? true : navigator.onLine !== false;
    if (this.activeKind === "drive") {
      const mirrorStats = this.drive.getMirrorStats();
      const pendingCount = mirrorStats.pendingBlobs;
      let status = this.drive.syncStatus;
      if (!online) status = mirrorStats.dirty || pendingCount > 0 ? "queued" : "offline";
      else if (mirrorStats.dirty || pendingCount > 0) status = "queued";
      else if (!this.drive.isConnected()) status = "stale";
      return {
        kind: "drive",
        status,
        online,
        dirty: mirrorStats.dirty,
        pendingCount,
        lastSyncedAt: this.drive.lastSyncedAt,
      };
    }
    if (this.activeKind === "rust") {
      return {
        kind: "rust",
        status: !online ? "offline" : this.rustLastSyncedAt ? "synced" : "idle",
        online,
        dirty: false,
        pendingCount: 0,
        lastSyncedAt: this.rustLastSyncedAt,
      };
    }
    return {
      kind: "local",
      status: online ? "local" : "offline",
      online,
      dirty: false,
      pendingCount: 0,
      lastSyncedAt: null,
    };
  }

  async syncNow({ silent = false } = {}) {
    if (this.activeKind === "drive") {
      return this.drive.syncNow({ silent });
    }
    if (this.activeKind === "rust") {
      const health = await this.rust.probeHealth();
      if (!health) {
        if (silent) return { synced: false, stale: true, changed: false, remoteWins: 0 };
        throw new Error("Rust server unreachable");
      }
      this.rustLastSyncedAt = Date.now();
      return { synced: true, stale: false, changed: true, remoteWins: 0 };
    }
    return { synced: true, stale: false, changed: false, remoteWins: 0 };
  }

  persistPrefs() {
    savePrefs(this.prefs);
  }

  async applyLocalQuota(mode) {
    const m = String(mode || "2g").toLowerCase();
    const map = {
      "512m": 512 * 1024 * 1024,
      "2g": 2 * 1024 * 1024 * 1024,
      "5g": 5 * 1024 * 1024 * 1024,
      "10g": 10 * 1024 * 1024 * 1024,
    };
    if (m === "auto") {
      this.local.setQuotaBytes(await this.local.detectAutoQuotaBytes());
    } else if (map[m]) {
      this.local.setQuotaBytes(map[m]);
    } else {
      this.local.setQuotaBytes(map["2g"]);
    }
  }

  getLocalQuotaMode() {
    return String(this.prefs.localQuotaMode || "2g").toLowerCase();
  }

  async setLocalQuotaMode(mode) {
    const normalized = ["512m", "2g", "5g", "10g", "auto"].includes(
      String(mode || "").toLowerCase()
    )
      ? String(mode).toLowerCase()
      : "2g";
    this.prefs.localQuotaMode = normalized;
    this.persistPrefs();
    await this.applyLocalQuota(normalized);
  }

  async init() {
    await this.applyLocalQuota(this.prefs.localQuotaMode || "2g");

    // Skip same-origin Rust API probe on static GitHub Pages hosts (prevents harmless 404 console noise).
    const isStaticPages =
      typeof window !== "undefined" &&
      window.location.hostname.endsWith(".github.io");
    if (!isStaticPages) {
      // Auto-detect same-origin Rust server (verifies JSON content-type + service ID)
      const sameOriginProbe = new RustApiAdapter("", "");
      const health = await sameOriginProbe.probeHealth();
      if (health) {
        this.serverDetected = true;
        this.rust.configure("", "");
        this.activeKind = "rust";
        const status = await this.rust.authStatus().catch(() => ({ configured: true, authenticated: false }));
        return { mode: "rust", sameOrigin: true, authStatus: status };
      }
    }

    // Check saved remote Rust server preference (if configured from GitHub Pages)
    if (this.prefs.adapter === "rust" && this.prefs.rustUrl) {
      this.rust.configure(this.prefs.rustUrl, this.prefs.rustToken || "");
      const remoteHealth = await this.rust.probeHealth();
      if (remoteHealth) {
        this.activeKind = "rust";
        const status = await this.rust.authStatus().catch(() => ({ configured: true, authenticated: false }));
        return { mode: "rust", sameOrigin: false, authStatus: status };
      }
    }

    // Preserve active Google Drive mode: load offline cache mirror FIRST, then restore session if online
    if (this.prefs.adapter === "drive" && this.prefs.driveClientId) {
      this.drive.setClientId(this.prefs.driveClientId);
      this.activeKind = "drive";
      await this.drive.loadMirror();
      const online = typeof navigator === "undefined" ? true : navigator.onLine !== false;
      if (!online) {
        this.drive.syncStatus =
          this.drive.dirty || this.drive.pendingBlobs.length > 0 ? "queued" : "offline";
        return { mode: "drive", sameOrigin: false, authStatus: null, driveRestored: false };
      }
      const restored = await this.drive.restoreSession();
      if (!restored && !this.drive.dirty && this.drive.pendingBlobs.length === 0) {
        this.drive.syncStatus = "stale";
      }
      return { mode: "drive", sameOrigin: false, authStatus: null, driveRestored: restored };
    }

    this.activeKind = "local";
    return { mode: "local", sameOrigin: false, authStatus: null };
  }

  setMode(kind) {
    this.activeKind = kind;
    this.prefs.adapter = kind;
    this.persistPrefs();
  }

  setRustConfig(url, token = "") {
    this.prefs.rustUrl = String(url || "").trim().replace(/\/+$/, "");
    this.prefs.rustToken = String(token || "");
    this.rust.configure(this.prefs.rustUrl, this.prefs.rustToken);
    this.persistPrefs();
  }

  setDriveClientId(clientId) {
    this.prefs.driveClientId = String(clientId || "").trim();
    this.drive.setClientId(this.prefs.driveClientId);
    this.persistPrefs();
  }

  async enableVaultEncryption(passphrase) {
    const { key, saltB64, verifier } = await createVaultVerifier(passphrase);
    this.vaultKey = key;
    this.vaultSaltB64 = saltB64;
    this.prefs.vaultVerifier = verifier;
    this.persistPrefs();
  }

  async unlockVault(passphrase) {
    if (!this.prefs.vaultVerifier) return true;
    const { key, saltB64 } = await unlockVaultKey(passphrase, this.prefs.vaultVerifier);
    this.vaultKey = key;
    this.vaultSaltB64 = saltB64;
    return true;
  }

  lockVault() {
    this.vaultKey = null;
    this.vaultSaltB64 = null;
  }

  disableVaultEncryption() {
    this.vaultKey = null;
    this.vaultSaltB64 = null;
    delete this.prefs.vaultVerifier;
    this.persistPrefs();
  }

  async listProjects() {
    return this.adapter.listProjects();
  }

  async saveProject(project) {
    return this.adapter.saveProject(project);
  }

  async deleteProject(projectId) {
    return this.adapter.deleteProject(projectId);
  }

  async listAssets(projectId) {
    return this.adapter.listAssets(projectId);
  }

  async uploadFile({ id, projectId, kind, file }) {
    let buffer = await file.arrayBuffer();
    let encrypted = false;
    let mimeType = file.type || "application/octet-stream";

    if (this.vaultKey) {
      buffer = await encryptBlobBytes(this.vaultKey, buffer);
      encrypted = true;
      mimeType = "application/octet-stream";
    }

    return this.adapter.putAssetBytes({
      id,
      projectId,
      kind,
      name: file.name || "asset",
      mimeType,
      arrayBuffer: buffer,
      encrypted,
    });
  }

  async uploadBlob({ id, projectId, kind, name, mimeType, blob }) {
    let buffer = await blob.arrayBuffer();
    let encrypted = false;
    let finalMime = mimeType || blob.type || "application/octet-stream";

    if (this.vaultKey) {
      buffer = await encryptBlobBytes(this.vaultKey, buffer);
      encrypted = true;
      finalMime = "application/octet-stream";
    }

    return this.adapter.putAssetBytes({
      id,
      projectId,
      kind,
      name,
      mimeType: finalMime,
      arrayBuffer: buffer,
      encrypted,
    });
  }

  async addLinkAsset(params) {
    return this.adapter.addLinkAsset(params);
  }

  async readAssetDecryptedBlob(asset) {
    const raw = await this.adapter.getAssetBytes(asset);
    if (asset.encrypted || isEncryptedBlobBytes(raw)) {
      if (!this.vaultKey) {
        throw new Error("Vault is locked — unlock to preview encrypted asset");
      }
      const decrypted = await decryptBlobBytes(this.vaultKey, raw);
      const fallbackMime = inferMimeFromName(asset.name);
      return new Blob([decrypted], { type: fallbackMime });
    }
    return new Blob([raw], { type: asset.mime_type || inferMimeFromName(asset.name) });
  }

  async deleteAsset(assetId) {
    return this.adapter.deleteAsset(assetId);
  }

  async getStorageStats(projects) {
    return this.adapter.getStorageStats(projects);
  }

  async cleanupOrphans() {
    return this.adapter.cleanupOrphans();
  }

  async exportVaultBundle(passphrase = "") {
    const rawBundle = await this.adapter.exportBundle();
    if (passphrase) {
      const { key, saltB64, verifier } = await createVaultVerifier(passphrase);
      const envelope = await encryptJson(key, saltB64, rawBundle);
      return {
        format: "obsidian-studio-vault",
        version: 1,
        encrypted: true,
        verifier,
        envelope,
      };
    }
    return {
      format: "obsidian-studio-vault",
      ...rawBundle,
    };
  }

  async importVaultBundle(parsedJson, passphrase = "") {
    let bundle = parsedJson;
    if (parsedJson.encrypted && parsedJson.envelope) {
      if (!passphrase) throw new Error("Passphrase required for encrypted .obvault");
      const { key } = await unlockVaultKey(passphrase, parsedJson.verifier || parsedJson.envelope);
      bundle = await decryptJson(key, parsedJson.envelope);
    }
    return this.adapter.importBundle(bundle);
  }
}

export function inferMimeFromName(name) {
  const lower = String(name || "").toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".mp4")) return "video/mp4";
  if (lower.endsWith(".webm")) return "video/webm";
  if (lower.endsWith(".mov")) return "video/quicktime";
  if (lower.endsWith(".mp3")) return "audio/mpeg";
  if (lower.endsWith(".wav")) return "audio/wav";
  if (lower.endsWith(".ogg")) return "audio/ogg";
  if (lower.endsWith(".flac")) return "audio/flac";
  if (lower.endsWith(".md")) return "text/markdown";
  if (lower.endsWith(".json")) return "application/json";
  if (lower.endsWith(".txt")) return "text/plain";
  return "application/octet-stream";
}
