// Full-screen zero-fillet Teleprompter Mode for filming on phone, tablet, or desktop.
// Zero top-level DOM/window accesses so pure helpers are directly testable in Node.
// Safe DOM creation and CSS class / SVG attribute updates only (strict CSP compliant).

import { createIcon } from "../icons.js";
import { clearNode, el, iconBtn } from "../dom.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const PREFS_KEY = "obsidian_teleprompter_prefs_v1";

export const TP_SPEED_MIN = 10;
export const TP_SPEED_MAX = 220;
export const TP_SPEED_STEP = 10;
export const TP_SIZE_MIN = 1;
export const TP_SIZE_MAX = 5;
export const TP_SIZE_LABELS = ["S", "M", "L", "XL", "2XL"];
export const TP_DEFAULTS = {
  speed: 55,
  sizeStep: 3,
  mirror: false,
  includeHook: true,
  countdown: false,
  guide: true,
};

export function clampTeleprompterSpeed(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return TP_DEFAULTS.speed;
  return Math.max(TP_SPEED_MIN, Math.min(TP_SPEED_MAX, Math.round(n)));
}

export function clampTeleprompterSize(step) {
  const n = Number(step);
  if (!Number.isFinite(n)) return TP_DEFAULTS.sizeStep;
  return Math.max(TP_SIZE_MIN, Math.min(TP_SIZE_MAX, Math.round(n)));
}

function parseLines(raw) {
  return String(raw || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      if (line.startsWith("[")) {
        return { kind: "cue", text: line };
      }
      if (line.startsWith("#")) {
        const cleaned = line.replace(/^#+\s*/, "").trim();
        return cleaned ? { kind: "cue", text: cleaned } : null;
      }
      return { kind: "line", text: line };
    })
    .filter(Boolean);
}

export function buildTeleprompterBlocks({ hook = "", script = "", includeHook = true } = {}) {
  const hookLines = includeHook ? parseLines(hook) : [];
  const scriptLines = parseLines(script);
  const blocks = [];

  if (hookLines.length > 0) {
    blocks.push({ kind: "section", text: "HOOK" });
    blocks.push(...hookLines);
  }
  if (scriptLines.length > 0) {
    if (hookLines.length > 0) {
      blocks.push({ kind: "section", text: "SCRIPT" });
    }
    blocks.push(...scriptLines);
  }
  return blocks;
}

export function computeScrollProgress(scrollTop, scrollHeight, clientHeight) {
  const maxScroll = Math.max(0, (Number(scrollHeight) || 0) - (Number(clientHeight) || 0));
  if (maxScroll === 0) return 0;
  const pct = Math.round(((Number(scrollTop) || 0) / maxScroll) * 100);
  return Math.max(0, Math.min(100, pct));
}

export function estimateRemainingSeconds(scrollTop, scrollHeight, clientHeight, speedPxPerSec) {
  const speed = Number(speedPxPerSec) || 0;
  const rem = Math.max(
    0,
    (Number(scrollHeight) || 0) - (Number(clientHeight) || 0) - (Number(scrollTop) || 0)
  );
  if (rem <= 0 || speed <= 0) return 0;
  return Math.ceil(rem / speed);
}

export function formatPromptClock(totalSeconds) {
  const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const m = Math.floor(s / 60);
  const r = String(s % 60).padStart(2, "0");
  return `${m}:${r}`;
}

function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return {
      speed: clampTeleprompterSpeed(parsed.speed),
      sizeStep: clampTeleprompterSize(parsed.sizeStep),
      mirror: Boolean(parsed.mirror),
      includeHook: parsed.includeHook === undefined ? TP_DEFAULTS.includeHook : Boolean(parsed.includeHook),
      countdown: Boolean(parsed.countdown),
      guide: parsed.guide === undefined ? TP_DEFAULTS.guide : Boolean(parsed.guide),
    };
  } catch {
    return { ...TP_DEFAULTS };
  }
}

function savePrefs(prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

export function openTeleprompterOverlay({ project, mountOverlay, closeModal }) {
  if (!project || typeof mountOverlay !== "function") return;

  const prefs = loadPrefs();
  const hasHook = Boolean(String(project.plan?.hook || "").trim());
  let blocks = [];
  let playing = false;
  let countingDown = false;
  let countdownTimer = null;
  let rafId = null;
  let lastTs = 0;
  let scrollPos = 0;
  let wakeLockSentinel = null;
  let disposed = false;

  // Progress bar built strictly with SVG rect attribute updates (CSP-safe)
  const progressTrack = el("div", {
    class: "q-bar-track thin tp-progress-track",
    role: "progressbar",
    "aria-valuenow": "0",
    "aria-valuemin": "0",
    "aria-valuemax": "100",
  });
  const progressSvg = document.createElementNS(SVG_NS, "svg");
  progressSvg.setAttribute("viewBox", "0 0 100 10");
  progressSvg.setAttribute("preserveAspectRatio", "none");
  progressSvg.classList.add("q-bar-svg");
  const progressRect = document.createElementNS(SVG_NS, "rect");
  progressRect.setAttribute("x", "0");
  progressRect.setAttribute("y", "0");
  progressRect.setAttribute("width", "0");
  progressRect.setAttribute("height", "10");
  progressRect.setAttribute("class", "q-seg-fill-crit");
  progressSvg.appendChild(progressRect);
  progressTrack.appendChild(progressSvg);

  // Top bar elements
  const clockBadge = el("span", { class: "q-badge", title: "Estimated remaining time" }, "0:00");
  const pctBadge = el("span", { class: "q-badge", title: "Script progress" }, "0%");
  const hookBtn = hasHook
    ? el(
        "button",
        {
          type: "button",
          class: `q-btn compact${prefs.includeHook ? " primary" : ""}`,
          title: "Include opening hook (H)",
          "aria-label": "Toggle hook",
          "aria-pressed": prefs.includeHook ? "true" : "false",
          onClick: () => toggleHook(),
        },
        "HOOK"
      )
    : null;

  const fsBtn = iconBtn("fullscreen", "Toggle fullscreen (F)", () => toggleFullscreen(), {
    size: 14,
  });
  const closeBtn = iconBtn("close", "Close Teleprompter (Esc)", () => closeModal(), {
    size: 15,
  });

  const topBar = el("div", { class: "tp-top" }, [
    el("div", { class: "q-card-head-left" }, [
      createIcon("prompter", 15),
      el("span", { class: "q-card-title" }, project.title || "TELEPROMPTER"),
    ]),
    el("div", { class: "q-row-flex w-auto flex-wrap" }, [
      clockBadge,
      pctBadge,
      hookBtn,
      fsBtn,
      closeBtn,
    ]),
  ]);

  // Stage elements
  const guideEl = el("div", {
    class: prefs.guide ? "tp-guide" : "tp-guide hidden",
    "aria-hidden": "true",
  });
  const countdownBox = el("div", { class: "tp-countdown-box" }, "3");
  const countdownEl = el(
    "div",
    { class: "tp-countdown hidden", "aria-live": "assertive" },
    countdownBox
  );

  const scriptEl = el("div", {
    class: `tp-script tp-size-${prefs.sizeStep}${prefs.mirror ? " mirrored" : ""}`,
  });

  const viewport = el(
    "div",
    {
      class: "tp-viewport",
      tabindex: "0",
      "aria-label": "Teleprompter script viewport",
      onClick: () => {
        if (blocks.length > 0) togglePlay();
      },
    },
    scriptEl
  );

  const stage = el("div", { class: "tp-stage" }, [guideEl, countdownEl, viewport]);

  // Control dock elements
  const playBtn = el("button", {
    type: "button",
    class: "q-btn primary compact",
    title: "Play / Pause (Space)",
    "aria-label": "Play",
    onClick: () => togglePlay(),
  });
  const resetBtn = iconBtn("reset", "Reset to top (R)", () => resetScroll(), {
    bordered: true,
    size: 14,
  });
  const countdownToggleBtn = el(
    "button",
    {
      type: "button",
      class: `q-btn compact${prefs.countdown ? " primary" : ""}`,
      title: "3-second countdown before rolling",
      "aria-label": "Toggle 3-second countdown",
      "aria-pressed": prefs.countdown ? "true" : "false",
      onClick: () => toggleCountdownPref(),
    },
    "3S"
  );

  const speedValEl = el("span", { class: "tp-seg-val" }, `${prefs.speed} PX/S`);
  const speedDownBtn = el(
    "button",
    {
      type: "button",
      class: "q-seg-btn tp-seg-btn",
      title: "Slower (ArrowDown)",
      "aria-label": "Decrease scroll speed",
      onClick: () => adjustSpeed(-TP_SPEED_STEP),
    },
    createIcon("minus", 13)
  );
  const speedUpBtn = el(
    "button",
    {
      type: "button",
      class: "q-seg-btn tp-seg-btn",
      title: "Faster (ArrowUp)",
      "aria-label": "Increase scroll speed",
      onClick: () => adjustSpeed(TP_SPEED_STEP),
    },
    createIcon("plus", 13)
  );

  const sizeValEl = el(
    "span",
    { class: "tp-seg-val tp-seg-size" },
    TP_SIZE_LABELS[prefs.sizeStep - 1]
  );
  const sizeDownBtn = el(
    "button",
    {
      type: "button",
      class: "q-seg-btn tp-seg-btn",
      title: "Smaller text (-)",
      "aria-label": "Decrease text size",
      onClick: () => adjustSize(-1),
    },
    "A−"
  );
  const sizeUpBtn = el(
    "button",
    {
      type: "button",
      class: "q-seg-btn tp-seg-btn",
      title: "Larger text (+)",
      "aria-label": "Increase text size",
      onClick: () => adjustSize(1),
    },
    "A+"
  );

  const mirrorBtn = el(
    "button",
    {
      type: "button",
      class: `q-btn compact${prefs.mirror ? " primary" : ""}`,
      title: "Mirror horizontally (M)",
      "aria-label": "Toggle mirror mode",
      "aria-pressed": prefs.mirror ? "true" : "false",
      onClick: () => toggleMirror(),
    },
    [createIcon("mirror", 13), "MIRROR"]
  );

  const guideBtn = iconBtn("eye", "Toggle reading guide (G)", () => toggleGuide(), {
    active: prefs.guide,
    bordered: true,
    size: 14,
  });

  const controls = el("div", { class: "tp-controls" }, [
    el("div", { class: "tp-ctrl-group" }, [playBtn, resetBtn, countdownToggleBtn]),
    el("div", { class: "tp-ctrl-group" }, [
      el("div", { class: "q-seg-group", role: "group", "aria-label": "Scroll speed" }, [
        speedDownBtn,
        speedValEl,
        speedUpBtn,
      ]),
    ]),
    el("div", { class: "tp-ctrl-group" }, [
      el("div", { class: "q-seg-group", role: "group", "aria-label": "Text size" }, [
        sizeDownBtn,
        sizeValEl,
        sizeUpBtn,
      ]),
      mirrorBtn,
      guideBtn,
    ]),
  ]);

  const overlay = el(
    "div",
    {
      class: "tp-overlay",
      role: "dialog",
      "aria-modal": "true",
      "aria-label": "Teleprompter",
    },
    [topBar, el("div", { class: "tp-progress" }, progressTrack), stage, controls]
  );

  function renderScriptBlocks() {
    clearNode(scriptEl);
    blocks = buildTeleprompterBlocks({
      hook: project.plan?.hook || "",
      script: project.plan?.script || "",
      includeHook: prefs.includeHook,
    });
    if (blocks.length === 0) {
      scriptEl.appendChild(
        el("div", { class: "tp-empty" }, [
          createIcon("prompter", 28),
          el("span", { class: "q-card-title" }, "NO SCRIPT TEXT YET"),
          el(
            "span",
            { class: "mono text-11 ink-sec" },
            "WRITE HOOK OR SCRIPT IN PLAN"
          ),
        ])
      );
      playBtn.disabled = true;
      if (playing || countingDown) pausePlayback();
      return;
    }
    playBtn.disabled = false;
    for (const block of blocks) {
      if (block.kind === "section") {
        scriptEl.appendChild(el("div", { class: "tp-section-tag" }, block.text));
      } else if (block.kind === "cue") {
        scriptEl.appendChild(el("div", { class: "tp-cue" }, block.text));
      } else {
        scriptEl.appendChild(el("p", { class: "tp-line" }, block.text));
      }
    }
  }

  function updateScriptClasses() {
    scriptEl.className = `tp-script tp-size-${prefs.sizeStep}${prefs.mirror ? " mirrored" : ""}`;
  }

  function updatePlayButtonUi() {
    clearNode(playBtn);
    const active = playing || countingDown;
    playBtn.className = active ? "q-btn compact" : "q-btn primary compact";
    playBtn.setAttribute("aria-label", active ? "Pause" : "Play");
    playBtn.setAttribute("aria-pressed", active ? "true" : "false");
    playBtn.appendChild(createIcon(active ? "pause" : "play", 13));
    playBtn.appendChild(document.createTextNode(active ? "PAUSE" : "PLAY"));
  }

  function updateTelemetry() {
    const pct = computeScrollProgress(
      viewport.scrollTop,
      viewport.scrollHeight,
      viewport.clientHeight
    );
    const remSec = estimateRemainingSeconds(
      viewport.scrollTop,
      viewport.scrollHeight,
      viewport.clientHeight,
      prefs.speed
    );
    pctBadge.textContent = `${pct}%`;
    clockBadge.textContent = formatPromptClock(remSec);
    progressRect.setAttribute("width", String(pct));
    progressTrack.setAttribute("aria-valuenow", String(pct));
  }

  function clearCountdown() {
    if (countdownTimer !== null) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
    countingDown = false;
    countdownEl.classList.add("hidden");
  }

  function cancelRaf() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function releaseWakeLock() {
    if (!wakeLockSentinel) return;
    const s = wakeLockSentinel;
    wakeLockSentinel = null;
    try {
      Promise.resolve(s.release()).catch(() => {});
    } catch {
      // ignore release failure
    }
  }

  async function acquireWakeLock() {
    if (disposed || !playing || wakeLockSentinel) return;
    if (typeof navigator === "undefined" || !navigator.wakeLock?.request) return;
    try {
      const sentinel = await navigator.wakeLock.request("screen");
      if (disposed || !playing) {
        Promise.resolve(sentinel.release()).catch(() => {});
        return;
      }
      wakeLockSentinel = sentinel;
      sentinel.addEventListener?.("release", () => {
        if (wakeLockSentinel === sentinel) wakeLockSentinel = null;
      });
    } catch {
      // ignore unsupported or denied wake lock
    }
  }

  function startScrollLoop() {
    if (disposed || blocks.length === 0) return;
    const maxScroll = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
    if (maxScroll > 0 && viewport.scrollTop >= maxScroll) {
      scrollPos = 0;
      viewport.scrollTop = 0;
    } else {
      scrollPos = viewport.scrollTop;
    }
    playing = true;
    lastTs = performance.now();
    updatePlayButtonUi();
    acquireWakeLock();

    const step = (now) => {
      if (!playing || disposed) return;
      const dt = Math.min(0.1, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;
      const limit = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
      scrollPos = Math.min(limit, scrollPos + prefs.speed * dt);
      viewport.scrollTop = Math.round(scrollPos);
      updateTelemetry();
      if (limit > 0 && scrollPos >= limit) {
        pausePlayback();
        return;
      }
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
  }

  function pausePlayback() {
    clearCountdown();
    playing = false;
    cancelRaf();
    releaseWakeLock();
    updatePlayButtonUi();
  }

  function togglePlay() {
    if (blocks.length === 0) return;
    if (playing || countingDown) {
      pausePlayback();
      return;
    }
    if (!prefs.countdown) {
      startScrollLoop();
      return;
    }
    countingDown = true;
    let remaining = 3;
    countdownBox.textContent = String(remaining);
    countdownEl.classList.remove("hidden");
    updatePlayButtonUi();
    countdownTimer = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        clearCountdown();
        startScrollLoop();
      } else {
        countdownBox.textContent = String(remaining);
      }
    }, 1000);
  }

  function resetScroll() {
    pausePlayback();
    scrollPos = 0;
    viewport.scrollTop = 0;
    updateTelemetry();
  }

  function adjustSpeed(delta) {
    prefs.speed = clampTeleprompterSpeed(prefs.speed + delta);
    speedValEl.textContent = `${prefs.speed} PX/S`;
    savePrefs(prefs);
    updateTelemetry();
  }

  function adjustSize(delta) {
    prefs.sizeStep = clampTeleprompterSize(prefs.sizeStep + delta);
    sizeValEl.textContent = TP_SIZE_LABELS[prefs.sizeStep - 1];
    updateScriptClasses();
    savePrefs(prefs);
    requestAnimationFrame(updateTelemetry);
  }

  function toggleMirror() {
    prefs.mirror = !prefs.mirror;
    mirrorBtn.className = `q-btn compact${prefs.mirror ? " primary" : ""}`;
    mirrorBtn.setAttribute("aria-pressed", prefs.mirror ? "true" : "false");
    updateScriptClasses();
    savePrefs(prefs);
  }

  function toggleGuide() {
    prefs.guide = !prefs.guide;
    guideEl.classList.toggle("hidden", !prefs.guide);
    guideBtn.classList.toggle("active", prefs.guide);
    guideBtn.setAttribute("aria-pressed", prefs.guide ? "true" : "false");
    savePrefs(prefs);
  }

  function toggleCountdownPref() {
    prefs.countdown = !prefs.countdown;
    countdownToggleBtn.className = `q-btn compact${prefs.countdown ? " primary" : ""}`;
    countdownToggleBtn.setAttribute("aria-pressed", prefs.countdown ? "true" : "false");
    savePrefs(prefs);
  }

  function toggleHook() {
    if (!hasHook) return;
    prefs.includeHook = !prefs.includeHook;
    if (hookBtn) {
      hookBtn.className = `q-btn compact${prefs.includeHook ? " primary" : ""}`;
      hookBtn.setAttribute("aria-pressed", prefs.includeHook ? "true" : "false");
    }
    savePrefs(prefs);
    renderScriptBlocks();
    scrollPos = 0;
    viewport.scrollTop = 0;
    requestAnimationFrame(updateTelemetry);
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement === overlay) {
        await document.exitFullscreen?.();
      } else if (overlay.requestFullscreen) {
        await overlay.requestFullscreen();
      }
    } catch {
      // ignore unsupported fullscreen API errors
    }
  }

  const onScroll = () => {
    if (Math.abs(viewport.scrollTop - Math.round(scrollPos)) > 2) {
      scrollPos = viewport.scrollTop;
    }
    updateTelemetry();
  };

  const onVisibilityChange = () => {
    if (document.visibilityState === "visible" && playing) {
      acquireWakeLock();
    }
  };

  const onKeyDown = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === " ") {
      e.preventDefault();
      togglePlay();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      adjustSpeed(TP_SPEED_STEP);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      adjustSpeed(-TP_SPEED_STEP);
    } else if (e.key === "+" || e.key === "=") {
      e.preventDefault();
      adjustSize(1);
    } else if (e.key === "-" || e.key === "_") {
      e.preventDefault();
      adjustSize(-1);
    } else if (e.key.toLowerCase() === "r") {
      e.preventDefault();
      resetScroll();
    } else if (e.key.toLowerCase() === "m") {
      e.preventDefault();
      toggleMirror();
    } else if (e.key.toLowerCase() === "g") {
      e.preventDefault();
      toggleGuide();
    } else if (e.key.toLowerCase() === "f") {
      e.preventDefault();
      toggleFullscreen();
    } else if (e.key.toLowerCase() === "h" && hasHook) {
      e.preventDefault();
      toggleHook();
    }
  };

  viewport.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("keydown", onKeyDown);
  document.addEventListener("visibilitychange", onVisibilityChange);

  const cleanup = () => {
    disposed = true;
    clearCountdown();
    playing = false;
    cancelRaf();
    releaseWakeLock();
    viewport.removeEventListener("scroll", onScroll);
    window.removeEventListener("keydown", onKeyDown);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    if (document.fullscreenElement === overlay) {
      try {
        Promise.resolve(document.exitFullscreen?.()).catch(() => {});
      } catch {
        // ignore exit error
      }
    }
  };

  renderScriptBlocks();
  updatePlayButtonUi();
  mountOverlay(overlay, cleanup);
  requestAnimationFrame(() => {
    updateTelemetry();
    viewport.focus({ preventScroll: true });
  });
}
