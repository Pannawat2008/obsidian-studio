// Self-Host Rust Axum API Adapter.
// Works both same-origin (HttpOnly cookie) and cross-origin from GitHub Pages (Bearer token).

export class RustApiAdapter {
  constructor(baseUrl = "", token = "") {
    this.kind = "rust";
    this.label = "Rust Server";
    this.baseUrl = String(baseUrl || "").trim().replace(/\/+$/, "");
    this.token = String(token || "");
    this.sameOrigin = !this.baseUrl;
  }

  configure(baseUrl, token = "") {
    this.baseUrl = String(baseUrl || "").trim().replace(/\/+$/, "");
    this.token = String(token || "");
    this.sameOrigin = !this.baseUrl;
  }

  url(path) {
    return `${this.baseUrl}${path}`;
  }

  headers(extra = {}) {
    const h = { ...extra };
    if (this.token) {
      h.Authorization = `Bearer ${this.token}`;
    }
    return h;
  }

  async request(path, opts = {}) {
    const res = await fetch(this.url(path), {
      ...opts,
      headers: this.headers(opts.headers || {}),
      credentials: this.sameOrigin ? "include" : "omit",
    });
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    const isJson = ct.includes("application/json");
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      if (isJson) {
        const body = await res.json().catch(() => null);
        if (body && body.error) msg = body.error;
      }
      const err = new Error(msg);
      err.status = res.status;
      throw err;
    }
    if (isJson) return res.json();
    return res;
  }

  async probeHealth() {
    try {
      const res = await fetch(this.url("/api/v1/health"), {
        credentials: this.sameOrigin ? "include" : "omit",
      });
      if (!res.ok) return null;
      const ct = (res.headers.get("content-type") || "").toLowerCase();
      if (!ct.includes("application/json")) return null;
      const data = await res.json();
      if (data && data.service === "obsidian-studio") return data;
      return null;
    } catch {
      return null;
    }
  }

  async authStatus() {
    return this.request("/api/v1/auth/status");
  }

  async setup(passphrase) {
    const data = await this.request("/api/v1/auth/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passphrase }),
    });
    this.token = data.token || "";
    return data;
  }

  async login(passphrase) {
    const data = await this.request("/api/v1/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passphrase }),
    });
    this.token = data.token || "";
    return data;
  }

  async logout() {
    await this.request("/api/v1/auth/logout", { method: "POST" }).catch(() => {});
    this.token = "";
  }

  async listProjects() {
    const data = await this.request("/api/v1/projects");
    return data.projects || [];
  }

  async saveProject(project) {
    return this.request(`/api/v1/projects/${encodeURIComponent(project.id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(project),
    });
  }

  async deleteProject(projectId) {
    return this.request(`/api/v1/projects/${encodeURIComponent(projectId)}`, {
      method: "DELETE",
    });
  }

  async listAssets(projectId) {
    const data = await this.request(`/api/v1/projects/${encodeURIComponent(projectId)}/assets`);
    return data.assets || [];
  }

  async putAssetBytes({ id, projectId, kind, name, mimeType, arrayBuffer, encrypted }) {
    const form = new FormData();
    if (id) form.append("id", id);
    form.append("kind", kind);
    form.append("name", name);
    form.append("encrypted", encrypted ? "true" : "false");
    const blob = new Blob([arrayBuffer], { type: mimeType || "application/octet-stream" });
    form.append("file", blob, name);

    const data = await this.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/assets`,
      { method: "POST", body: form }
    );
    return data.asset;
  }

  async addLinkAsset({ id, projectId, name, url }) {
    const data = await this.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/assets`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, name, url }),
      }
    );
    return data.asset;
  }

  async getAssetBytes(asset) {
    const res = await this.request(`/api/v1/assets/${encodeURIComponent(asset.id)}/blob`);
    return res.arrayBuffer();
  }

  async deleteAsset(assetId) {
    return this.request(`/api/v1/assets/${encodeURIComponent(assetId)}`, {
      method: "DELETE",
    });
  }

  async getStorageStats() {
    return this.request("/api/v1/storage/stats");
  }

  async cleanupOrphans() {
    return this.request("/api/v1/storage/cleanup", { method: "POST" });
  }

  async exportBundle() {
    return this.request("/api/v1/vault/export");
  }

  async importBundle(bundle) {
    return this.request("/api/v1/vault/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(bundle),
    });
  }
}
