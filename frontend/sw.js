// Obsidian Studio — Network-First App Shell Service Worker
// Scoped strictly to ./ so it works identically on GitHub Pages (/obsidian-studio/)
// and self-hosted Rust Axum server (/). Never intercepts /api/ or Google OAuth/Drive calls.

const CACHE_NAME = "obsidian-shell-v3";

const APP_SHELL = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./assets/icon.svg",
  "./assets/icon-192.png",
  "./assets/icon-512.png",
  "./css/tokens.css",
  "./css/layout.css",
  "./css/components.css",
  "./js/app.js",
  "./js/icons.js",
  "./js/dom.js",
  "./js/validation.js",
  "./js/crypto.js",
  "./js/sample.js",
  "./js/storage/adapter.js",
  "./js/storage/local-vault.js",
  "./js/storage/rust-api.js",
  "./js/storage/google-drive.js",
  "./js/storage/sync-merge.js",
  "./js/storage/offline-mirror.js",
  "./js/views/plan-view.js",
  "./js/views/file-view.js",
  "./js/views/data-view.js",
  "./js/views/storage-view.js",
  "./js/views/teleprompter.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(
          APP_SHELL.map((url) =>
            cache.add(new Request(url, { cache: "reload" }))
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith("obsidian-shell-") && k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

function shouldSkip(url) {
  if (url.origin !== self.location.origin) return true;
  if (!url.href.startsWith(self.registration.scope)) return true;
  if (url.pathname.includes("/api/")) return true;
  return false;
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }
  if (shouldSkip(url)) return;

  event.respondWith(networkFirst(req, url));
});

async function networkFirst(req, url) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const res = await fetch(req);
    if (res && res.status === 200 && res.type === "basic") {
      // Cache under normalized path (without cache-bust query params like ?v=...)
      const cleanUrl = `${url.origin}${url.pathname}`;
      cache.put(cleanUrl, res.clone()).catch(() => {});
    }
    return res;
  } catch {
    const exact = await cache.match(req);
    if (exact) return exact;
    const clean = await cache.match(`${url.origin}${url.pathname}`);
    if (clean) return clean;
    if (req.mode === "navigate") {
      const shell = await cache.match(new URL("./index.html", self.registration.scope).href);
      if (shell) return shell;
      const root = await cache.match(self.registration.scope);
      if (root) return root;
    }
    return new Response("Offline", { status: 503, statusText: "Offline" });
  }
}
