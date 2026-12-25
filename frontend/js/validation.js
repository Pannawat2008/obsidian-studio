// Shared validation rules mirroring crates/obsidian-core/src/validation.rs

export const TITLE_MAX_CHARS = 100;
export const DESC_MAX_CHARS = 5000;
export const TAGS_MAX_CHARS = 500;
export const URL_MAX_CHARS = 2048;

export function countChars(str) {
  return [...String(str || "")].length;
}

export function countTagsChars(tags) {
  const cleaned = (tags || [])
    .map((t) => String(t || "").trim())
    .filter(Boolean);
  if (cleaned.length === 0) return 0;
  return (
    cleaned.reduce((acc, t) => acc + countChars(t), 0) +
    Math.max(0, cleaned.length - 1)
  );
}

export function parseTimestampSeconds(ts) {
  const trimmed = String(ts || "").trim();
  if (!trimmed) return null;
  const parts = trimmed.split(":");
  if (parts.length === 2) {
    const [mm, ss] = parts;
    if (!/^\d{1,3}$/.test(mm) || !/^\d{2}$/.test(ss)) return null;
    const m = Number(mm);
    const s = Number(ss);
    if (s >= 60) return null;
    return m * 60 + s;
  }
  if (parts.length === 3) {
    const [hh, mm, ss] = parts;
    if (!/^\d{1,3}$/.test(hh) || !/^\d{2}$/.test(mm) || !/^\d{2}$/.test(ss)) {
      return null;
    }
    const h = Number(hh);
    const m = Number(mm);
    const s = Number(ss);
    if (m >= 60 || s >= 60) return null;
    return h * 3600 + m * 60 + s;
  }
  return null;
}

export function validateChapters(chapters) {
  const list = chapters || [];
  if (list.length === 0) return { valid: true, error: null };
  let prev = null;
  for (let i = 0; i < list.length; i += 1) {
    const secs = parseTimestampSeconds(list[i].time);
    if (secs === null) {
      return { valid: false, error: `Invalid time: ${list[i].time}` };
    }
    if (i === 0 && secs !== 0) {
      return { valid: false, error: "First chapter must start at 00:00" };
    }
    if (prev !== null && secs <= prev) {
      return { valid: false, error: "Chapters must ascend strictly" };
    }
    prev = secs;
  }
  return { valid: true, error: null };
}

export function formatChaptersForYoutube(chapters) {
  return (chapters || [])
    .filter((c) => c && c.time && c.title)
    .map((c) => `${c.time.trim()} ${c.title.trim()}`)
    .join("\n");
}

export function validateExternalUrl(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed || countChars(trimmed) > URL_MAX_CHARS) {
    return { valid: false, url: null, error: "URL length out of bounds" };
  }
  if (/[\s\u0000-\u001F\u007F]/.test(trimmed)) {
    return { valid: false, url: null, error: "Whitespace or control chars" };
  }
  const lower = trimmed.toLowerCase();
  let rest = null;
  if (lower.startsWith("https://")) {
    rest = lower.slice(8);
  } else if (lower.startsWith("http://")) {
    rest = lower.slice(7);
  } else {
    return { valid: false, url: null, error: "Only http:// or https://" };
  }
  const endIdx = rest.search(/[/?#]/);
  const host = endIdx === -1 ? rest : rest.slice(0, endIdx);
  if (!host || host.startsWith(".") || host.includes("@")) {
    return { valid: false, url: null, error: "Invalid host" };
  }
  return { valid: true, url: trimmed, error: null };
}

export function sanitizeFilename(raw) {
  const input = String(raw || "");
  if (/^[.\s\u0000-\u001F\u007F]*$/.test(input)) return "unnamed-asset";
  let cleaned = input.replace(/[\u0000-\u001F\u007F/\\:*?"<>|]/g, "_");
  while (cleaned.includes("..")) {
    cleaned = cleaned.replaceAll("..", "_");
  }
  cleaned = cleaned.trim().replace(/^\.+|\.+$/g, "");
  if (!cleaned) return "unnamed-asset";
  return [...cleaned].slice(0, 180).join("");
}

export function validateProjectMeta(project) {
  const errors = [];
  const titleLen = countChars((project.title || "").trim());
  if (titleLen === 0) errors.push("Title required");
  if (titleLen > TITLE_MAX_CHARS) errors.push(`Title > ${TITLE_MAX_CHARS}`);
  if (countChars(project.data?.description || "") > DESC_MAX_CHARS) {
    errors.push(`Description > ${DESC_MAX_CHARS}`);
  }
  if (countTagsChars(project.data?.tags || []) > TAGS_MAX_CHARS) {
    errors.push(`Tags > ${TAGS_MAX_CHARS}`);
  }
  const chapRes = validateChapters(project.data?.chapters || []);
  if (!chapRes.valid) errors.push(chapRes.error);
  for (const ref of project.data?.references || []) {
    const r = validateExternalUrl(ref.url);
    if (!r.valid) errors.push(r.error);
  }
  return errors;
}

export function formatProjectMarkdown(project) {
  const lines = [
    `# ${project.title}`,
    "",
    `- Stage: ${project.stage}`,
    `- Format: ${project.format}`,
    `- Visibility: ${project.visibility}`,
    project.target_date ? `- Target: ${project.target_date}` : null,
    "",
    "## Hook",
    project.plan?.hook || "",
    "",
    "## Description",
    project.data?.description || "",
    "",
    "## Chapters",
    formatChaptersForYoutube(project.data?.chapters || []),
    "",
    "## Tags",
    (project.data?.tags || []).join(", "),
  ].filter((v) => v !== null);
  return lines.join("\n");
}
