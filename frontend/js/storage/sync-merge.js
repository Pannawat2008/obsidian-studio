// Pure deterministic conflict-safe manifest merge & sync-age formatting utilities.
// Zero DOM dependencies so Node.js unit tests can verify every edge case.

const DEFAULT_TOMBSTONE_MAX_AGE_MS = 30 * 86400_000;

function toMs(isoOrNum) {
  if (typeof isoOrNum === "number" && Number.isFinite(isoOrNum)) return isoOrNum;
  if (!isoOrNum) return 0;
  const parsed = Date.parse(String(isoOrNum));
  return Number.isFinite(parsed) ? parsed : 0;
}

function stableStringify(val) {
  if (val === null || typeof val !== "object") return JSON.stringify(val);
  if (Array.isArray(val)) return `[${val.map(stableStringify).join(",")}]`;
  const keys = Object.keys(val).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(val[k])}`).join(",")}}`;
}

export function normalizeManifest(raw) {
  const m = raw && typeof raw === "object" ? raw : {};
  return {
    version: 1,
    projects: Array.isArray(m.projects) ? m.projects.filter((p) => p && p.id) : [],
    assets: Array.isArray(m.assets) ? m.assets.filter((a) => a && a.id) : [],
    blobFileIds:
      m.blobFileIds && typeof m.blobFileIds === "object" ? { ...m.blobFileIds } : {},
    deletedProjects:
      m.deletedProjects && typeof m.deletedProjects === "object"
        ? { ...m.deletedProjects }
        : {},
    deletedAssets:
      m.deletedAssets && typeof m.deletedAssets === "object"
        ? { ...m.deletedAssets }
        : {},
  };
}

export function pruneTombstones(map, maxAgeMs = DEFAULT_TOMBSTONE_MAX_AGE_MS, nowMs = Date.now()) {
  const out = {};
  if (!map || typeof map !== "object") return out;
  for (const [id, ts] of Object.entries(map)) {
    const ms = toMs(ts);
    if (ms > 0 && nowMs - ms <= maxAgeMs) {
      out[id] = new Date(ms).toISOString();
    }
  }
  return out;
}

function mergeTombstoneMaps(a, b, nowMs) {
  const combined = {};
  for (const [id, ts] of Object.entries(a || {})) {
    const ms = toMs(ts);
    if (ms > 0) combined[id] = new Date(ms).toISOString();
  }
  for (const [id, ts] of Object.entries(b || {})) {
    const ms = toMs(ts);
    if (ms > 0 && ms > toMs(combined[id])) {
      combined[id] = new Date(ms).toISOString();
    }
  }
  return pruneTombstones(combined, DEFAULT_TOMBSTONE_MAX_AGE_MS, nowMs);
}

export function mergeManifests(localRaw, remoteRaw, nowMs = Date.now()) {
  const local = normalizeManifest(localRaw);
  const remote = normalizeManifest(remoteRaw);

  const deletedProjects = mergeTombstoneMaps(
    local.deletedProjects,
    remote.deletedProjects,
    nowMs
  );
  const deletedAssets = mergeTombstoneMaps(
    local.deletedAssets,
    remote.deletedAssets,
    nowMs
  );

  let remoteWins = 0;
  let localWins = 0;

  // Merge projects by id, preferring newer updated_at unless deleted by a strictly newer tombstone
  const localProjMap = new Map(local.projects.map((p) => [p.id, p]));
  const remoteProjMap = new Map(remote.projects.map((p) => [p.id, p]));
  const projIds = new Set([...localProjMap.keys(), ...remoteProjMap.keys()]);

  const mergedProjects = [];
  for (const id of projIds) {
    const lp = localProjMap.get(id);
    const rp = remoteProjMap.get(id);
    let chosen = null;

    if (lp && rp) {
      const lMs = toMs(lp.updated_at || lp.created_at);
      const rMs = toMs(rp.updated_at || rp.created_at);
      const same = stableStringify(lp) === stableStringify(rp);
      if (rMs > lMs) {
        chosen = rp;
        if (!same) remoteWins += 1;
      } else if (lMs > rMs) {
        chosen = lp;
        if (!same) localWins += 1;
      } else {
        chosen = rp;
        if (!same) remoteWins += 1;
      }
    } else {
      chosen = lp || rp;
    }

    if (!chosen) continue;
    const chosenMs = toMs(chosen.updated_at || chosen.created_at);
    const delMs = toMs(deletedProjects[id]);
    if (delMs > 0 && delMs > chosenMs) {
      continue;
    }
    mergedProjects.push(chosen);
  }

  mergedProjects.sort((a, b) =>
    String(b.updated_at || b.created_at || "").localeCompare(
      String(a.updated_at || a.created_at || "")
    )
  );

  const liveProjectIds = new Set(mergedProjects.map((p) => p.id));

  // Merge assets by id, keeping those belonging to live projects and not superseded by tombstones
  const localAstMap = new Map(local.assets.map((a) => [a.id, a]));
  const remoteAstMap = new Map(remote.assets.map((a) => [a.id, a]));
  const astIds = new Set([...localAstMap.keys(), ...remoteAstMap.keys()]);

  const mergedAssets = [];
  for (const id of astIds) {
    const la = localAstMap.get(id);
    const ra = remoteAstMap.get(id);
    let chosen = null;

    if (la && ra) {
      const lMs = toMs(la.created_at);
      const rMs = toMs(ra.created_at);
      chosen = lMs > rMs ? la : ra;
    } else {
      chosen = la || ra;
    }

    if (!chosen || !liveProjectIds.has(chosen.project_id)) continue;
    const chosenMs = toMs(chosen.created_at);
    const delMs = toMs(deletedAssets[id]);
    if (delMs > 0 && delMs >= chosenMs) {
      continue;
    }
    mergedAssets.push(chosen);
  }

  mergedAssets.sort((a, b) =>
    String(b.created_at || "").localeCompare(String(a.created_at || ""))
  );

  const blobFileIds = { ...remote.blobFileIds, ...local.blobFileIds };

  const manifest = {
    version: 1,
    projects: mergedProjects,
    assets: mergedAssets,
    blobFileIds,
    deletedProjects,
    deletedAssets,
  };

  const mergedSig = stableStringify(manifest);
  const changed = mergedSig !== stableStringify(local);
  const needsUpload = mergedSig !== stableStringify(remote);

  return { manifest, remoteWins, localWins, changed, needsUpload };
}

export function formatSyncAge(timestampMs, nowMs = Date.now()) {
  if (!timestampMs || !Number.isFinite(timestampMs)) return "OFF";
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 45) return "NOW";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  return `${days}d`;
}
