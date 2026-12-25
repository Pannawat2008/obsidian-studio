// Safe DOM helpers — strictly createElement / textContent everywhere in Obsidian Studio.

import { createIcon } from "./icons.js";

export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class" || k === "className") {
      node.className = v;
    } else if (k === "dataset" && typeof v === "object") {
      for (const [dk, dv] of Object.entries(v)) {
        node.dataset[dk] = String(dv);
      }
    } else if (k.startsWith("on") && typeof v === "function") {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (k === "value" && ("value" in node)) {
      node.value = String(v);
    } else if (k === "checked" && ("checked" in node)) {
      node.checked = Boolean(v);
    } else if (k === "disabled") {
      node.disabled = Boolean(v);
    } else if (v === true) {
      node.setAttribute(k, "");
    } else {
      node.setAttribute(k, String(v));
    }
  }
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === "string" || typeof child === "number") {
      node.appendChild(document.createTextNode(String(child)));
    } else {
      node.appendChild(child);
    }
  }
  return node;
}

export function clearNode(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

export function iconBtn(iconName, label, onClick, opts = {}) {
  const cls = ["icon-btn"];
  if (opts.className) cls.push(opts.className);
  if (opts.active) cls.push("active");
  if (opts.bordered) cls.push("bordered");
  if (opts.signal) cls.push("signal");
  if (opts.danger) cls.push("danger");

  const children = [createIcon(iconName, opts.size || 16)];
  if (opts.badge !== undefined && opts.badge !== null) {
    children.push(el("span", { class: "q-badge" }, String(opts.badge)));
  }

  return el(
    "button",
    {
      type: "button",
      class: cls.join(" "),
      title: label,
      "aria-label": label,
      "aria-pressed": opts.active ? "true" : undefined,
      disabled: opts.disabled,
      onClick,
    },
    children
  );
}

export function uid(prefix = "id") {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  }
  return `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function estimateRuntime(scriptText) {
  const words = String(scriptText || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  if (words === 0) return { words: 0, label: "0:00" };
  const secs = Math.max(1, Math.round((words / 145) * 60));
  const m = Math.floor(secs / 60);
  const s = String(secs % 60).padStart(2, "0");
  return { words, label: `${m}:${s}` };
}

export function showToast(iconName, message, tone = "normal") {
  const root = document.getElementById("toast-root");
  if (!root) return;
  const item = el(
    "div",
    { class: `toast-item${tone === "signal" ? " signal" : ""}` },
    [createIcon(iconName, 14), el("span", { class: "truncate" }, message)]
  );
  root.appendChild(item);
  setTimeout(() => {
    item.remove();
  }, 2800);
}

export async function copyText(text, okMessage = "Copied") {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = el("textarea", { class: "sr-only" }, text);
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    showToast("check", okMessage);
    return true;
  } catch {
    showToast("alert", "Copy failed", "signal");
    return false;
  }
}

export function svgProgressBar(segments, thin = false, ariaValue = null) {
  const SVG_NS = "http://www.w3.org/2000/svg";
  const track = el("div", {
    class: `q-bar-track${thin ? " thin" : ""}`,
    role: ariaValue !== null ? "progressbar" : undefined,
    "aria-valuenow": ariaValue !== null ? String(ariaValue) : undefined,
  });
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 100 10");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.classList.add("q-bar-svg");

  let x = 0;
  for (const seg of segments) {
    const w = Math.max(0, Math.min(100 - x, Number(seg.pct) || 0));
    if (w <= 0) continue;
    const rect = document.createElementNS(SVG_NS, "rect");
    rect.setAttribute("x", x.toFixed(3));
    rect.setAttribute("y", "0");
    rect.setAttribute("width", w.toFixed(3));
    rect.setAttribute("height", "10");
    rect.setAttribute("class", `q-seg-fill-${seg.kind || "thumb"}`);
    if (seg.title) {
      const title = document.createElementNS(SVG_NS, "title");
      title.textContent = seg.title;
      rect.appendChild(title);
    }
    svg.appendChild(rect);
    x += w;
  }
  track.appendChild(svg);
  return track;
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = el("a", { href: url, download: filename, class: "hidden" });
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 200);
}
