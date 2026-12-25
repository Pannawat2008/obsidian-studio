// Dedicated Offline Cache Mirror & Pending Outbox for Google Drive mode.
// Uses its own IndexedDB database ("obsidian_drive_mirror_v1") so it never
// collides with the standalone Local Vault ("obsidian_studio_v1").

const MIRROR_DB_NAME = "obsidian_drive_mirror_v1";
const MIRROR_DB_VERSION = 1;
const SNAPSHOT_KEY = "drive_snapshot";

// Pure state helpers (zero DOM/IDB dependency — directly unit-testable in Node)

export function createEmptyMirrorMeta() {
  return {
    dirty: false,
    pendingBlobs: [],
    pendingCount: 0,
    savedAt: null,
  };
}

export function queuePendingBlob(pendingBlobs, sha256) {
  const list = Array.isArray(pendingBlobs) ? [...pendingBlobs] : [];
  if (!sha256 || list.includes(sha256)) return list;
  list.push(sha256);
  return list;
}

export function reconcilePendingBlobs(pendingBlobs, uploadedBlobFileIds) {
  const uploaded = uploadedBlobFileIds && typeof uploadedBlobFileIds === "object"
    ? uploadedBlobFileIds
    : {};
  const list = Array.isArray(pendingBlobs) ? pendingBlobs : [];
  return list.filter((sha) => Boolean(sha) && !uploaded[sha]);
}

export function summarizeMirrorState({ dirty = false, pendingBlobs = [], online = true, connected = false } = {}) {
  const pendingCount = Array.isArray(pendingBlobs) ? pendingBlobs.length : 0;
  const hasQueued = Boolean(dirty || pendingCount > 0);
  if (!online) {
    return { badge: "OFFLINE", pendingCount, hasQueued };
  }
  if (hasQueued) {
    return { badge: "QUEUED", pendingCount, hasQueued };
  }
  if (connected) {
    return { badge: "SYNCED", pendingCount: 0, hasQueued: false };
  }
  return { badge: "RE-AUTH", pendingCount: 0, hasQueued: false };
}

// IndexedDB persistence wrapper

function openMirrorDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(MIRROR_DB_NAME, MIRROR_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("meta")) {
        db.createObjectStore("meta", { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains("blobs")) {
        db.createObjectStore("blobs", { keyPath: "sha256" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("Mirror DB open failed"));
  });
}

export class DriveOfflineMirror {
  constructor() {
    this.dbPromise = null;
  }

  async db() {
    if (!this.dbPromise) {
      this.dbPromise = openMirrorDb();
    }
    return this.dbPromise;
  }

  async loadSnapshot() {
    try {
      const db = await this.db();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction("meta", "readonly");
        const req = tx.objectStore("meta").get(SNAPSHOT_KEY);
        req.onsuccess = () => resolve(req.result?.value || null);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return null;
    }
  }

  async saveSnapshot(snapshot) {
    try {
      const db = await this.db();
      await new Promise((resolve, reject) => {
        const tx = db.transaction("meta", "readwrite");
        tx.objectStore("meta").put({ key: SNAPSHOT_KEY, value: snapshot });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      return true;
    } catch {
      return false;
    }
  }

  async putBlob(sha256, arrayBuffer, mimeType = "application/octet-stream") {
    if (!sha256 || !arrayBuffer) return false;
    try {
      const db = await this.db();
      await new Promise((resolve, reject) => {
        const tx = db.transaction("blobs", "readwrite");
        tx.objectStore("blobs").put({
          sha256,
          data: arrayBuffer,
          mimeType,
          sizeBytes: arrayBuffer.byteLength || 0,
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      return true;
    } catch {
      return false;
    }
  }

  async getBlob(sha256) {
    if (!sha256) return null;
    try {
      const db = await this.db();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction("blobs", "readonly");
        const req = tx.objectStore("blobs").get(sha256);
        req.onsuccess = () => resolve(req.result?.data || null);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return null;
    }
  }

  async clearMirror() {
    try {
      const db = await this.db();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(["meta", "blobs"], "readwrite");
        tx.objectStore("meta").clear();
        tx.objectStore("blobs").clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      return true;
    } catch {
      return false;
    }
  }
}
