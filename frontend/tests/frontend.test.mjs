import test from "node:test";
import assert from "node:assert/strict";
import {
  TITLE_MAX_CHARS,
  TAGS_MAX_CHARS,
  countTagsChars,
  validateChapters,
  validateExternalUrl,
  sanitizeFilename,
  formatChaptersForYoutube,
} from "../js/validation.js";
import {
  createVaultVerifier,
  unlockVaultKey,
  encryptJson,
  decryptJson,
  encryptBlobBytes,
  decryptBlobBytes,
  isEncryptedBlobBytes,
} from "../js/crypto.js";
import { mergeManifests, formatSyncAge } from "../js/storage/sync-merge.js";
import {
  queuePendingBlob,
  reconcilePendingBlobs,
  summarizeMirrorState,
} from "../js/storage/offline-mirror.js";
import {
  clampTeleprompterSpeed,
  clampTeleprompterSize,
  buildTeleprompterBlocks,
  computeScrollProgress,
  estimateRemainingSeconds,
  formatPromptClock,
} from "../js/views/teleprompter.js";

test("validation mirrors YouTube title and tag limits", () => {
  assert.equal(TITLE_MAX_CHARS, 100);
  assert.equal(TAGS_MAX_CHARS, 500);
  assert.equal(countTagsChars(["rust", "axum", "obsidian"]), 4 + 1 + 4 + 1 + 8);
  assert.equal(countTagsChars([]), 0);
});

test("chapters require 00:00 start and strictly ascending order", () => {
  assert.equal(
    validateChapters([
      { time: "00:00", title: "Intro" },
      { time: "01:15", title: "Build" },
      { time: "1:00:00", title: "Deep Dive" },
    ]).valid,
    true
  );
  assert.equal(validateChapters([{ time: "00:05", title: "Late" }]).valid, false);
  assert.equal(
    validateChapters([
      { time: "00:00", title: "A" },
      { time: "00:30", title: "B" },
      { time: "00:30", title: "Dup" },
    ]).valid,
    false
  );
  assert.equal(
    formatChaptersForYoutube([
      { time: "00:00", title: "Intro" },
      { time: "02:00", title: "Demo" },
    ]),
    "00:00 Intro\n02:00 Demo"
  );
});

test("URL validation rejects XSS and non-HTTP schemes", () => {
  assert.equal(validateExternalUrl("https://drive.google.com/abc").valid, true);
  assert.equal(validateExternalUrl("http://localhost:8080").valid, true);
  assert.equal(validateExternalUrl("javascript:alert(1)").valid, false);
  assert.equal(validateExternalUrl("data:text/html,<svg>").valid, false);
  assert.equal(validateExternalUrl("file:///etc/passwd").valid, false);
});

test("filename sanitizer removes traversal and illegal chars", () => {
  assert.equal(sanitizeFilename("../../secret.png"), "____secret.png");
  assert.equal(sanitizeFilename("bad\x00name?.mp4"), "bad_name_.mp4");
  assert.equal(sanitizeFilename("..."), "unnamed-asset");
});

test("AES-256-GCM vault verifier, JSON envelope, and OBV1 binary blob round-trip", async () => {
  const { key, saltB64, verifier } = await createVaultVerifier("ObsidianTest#2026");

  // Unlock succeeds with right passphrase and fails with wrong one
  const unlocked = await unlockVaultKey("ObsidianTest#2026", verifier);
  assert.equal(unlocked.saltB64, saltB64);
  await assert.rejects(() => unlockVaultKey("wrong-pass", verifier));

  // JSON round-trip
  const payload = { title: "Secret Video Plan", tags: ["rust", "zero-fillet"] };
  const envelope = await encryptJson(key, saltB64, payload);
  const decoded = await decryptJson(unlocked.key, envelope);
  assert.deepEqual(decoded, payload);

  // OBV1 binary round-trip + tamper rejection
  const raw = new TextEncoder().encode("thumbnail-binary-data-123456").buffer;
  const encBuf = await encryptBlobBytes(key, raw);
  assert.equal(isEncryptedBlobBytes(encBuf), true);
  const decBuf = await decryptBlobBytes(unlocked.key, encBuf);
  assert.equal(new TextDecoder().decode(decBuf), "thumbnail-binary-data-123456");

  const tampered = new Uint8Array(encBuf.slice(0));
  tampered[tampered.length - 1] ^= 0xff;
  await assert.rejects(() => decryptBlobBytes(unlocked.key, tampered.buffer));
});

test("mergeManifests preserves distinct edits, resolves conflicts by updated_at, and honors tombstones", () => {
  const nowMs = Date.parse("2026-12-25T12:00:00Z");
  const local = {
    version: 1,
    projects: [
      { id: "vid-a", title: "Local Older A", updated_at: "2026-12-25T10:05:00Z" },
      { id: "vid-b", title: "Local Edit B", updated_at: "2026-12-25T10:07:00Z" },
      { id: "vid-del", title: "Should Be Deleted", updated_at: "2026-12-25T10:00:00Z" },
      { id: "vid-revived", title: "Edited After Delete", updated_at: "2026-12-25T11:00:00Z" },
    ],
    assets: [
      { id: "ast-1", project_id: "vid-b", name: "thumb-b.png", sha256: "aaa", created_at: "2026-12-25T10:07:00Z" },
      { id: "ast-del", project_id: "vid-a", name: "old.md", sha256: "bbb", created_at: "2026-12-25T10:00:00Z" },
    ],
    blobFileIds: { aaa: "drive-file-a", bbb: "drive-file-b" },
    deletedProjects: {},
    deletedAssets: {},
  };

  const remote = {
    version: 1,
    projects: [
      { id: "vid-a", title: "Remote Newer A", updated_at: "2026-12-25T10:08:00Z" },
      { id: "vid-c", title: "Phone Only C", updated_at: "2026-12-25T10:09:00Z" },
    ],
    assets: [
      { id: "ast-2", project_id: "vid-c", name: "phone.png", sha256: "ccc", created_at: "2026-12-25T10:09:00Z" },
    ],
    blobFileIds: { ccc: "drive-file-c" },
    deletedProjects: {
      "vid-del": "2026-12-25T10:30:00Z",
      "vid-revived": "2026-12-25T10:30:00Z",
    },
    deletedAssets: {
      "ast-del": "2026-12-25T10:20:00Z",
    },
  };

  const res = mergeManifests(local, remote, nowMs);
  const byId = new Map(res.manifest.projects.map((p) => [p.id, p]));
  assert.equal(byId.get("vid-a").title, "Remote Newer A");
  assert.equal(byId.get("vid-b").title, "Local Edit B");
  assert.equal(byId.get("vid-c").title, "Phone Only C");
  assert.equal(byId.has("vid-del"), false);
  assert.equal(byId.get("vid-revived").title, "Edited After Delete");
  assert.equal(res.remoteWins, 1);
  assert.equal(res.changed, true);
  assert.equal(res.needsUpload, true);

  const astIds = res.manifest.assets.map((a) => a.id).sort();
  assert.deepEqual(astIds, ["ast-1", "ast-2"]);
  assert.deepEqual(res.manifest.blobFileIds, {
    aaa: "drive-file-a",
    bbb: "drive-file-b",
    ccc: "drive-file-c",
  });
});

test("formatSyncAge formats elapsed intervals cleanly", () => {
  const now = 1_000_000_000;
  assert.equal(formatSyncAge(null, now), "OFF");
  assert.equal(formatSyncAge(now - 10_000, now), "NOW");
  assert.equal(formatSyncAge(now - 2 * 60_000, now), "2m");
  assert.equal(formatSyncAge(now - 3 * 3600_000, now), "3h");
  assert.equal(formatSyncAge(now - 2 * 86400_000, now), "2d");
});

test("offline mirror outbox deduplicates, reconciles uploaded blobs, and summarizes states", () => {
  let q = queuePendingBlob([], "sha-1");
  q = queuePendingBlob(q, "sha-1");
  q = queuePendingBlob(q, "sha-2");
  assert.deepEqual(q, ["sha-1", "sha-2"]);

  const remaining = reconcilePendingBlobs(q, { "sha-1": "drive-id-1" });
  assert.deepEqual(remaining, ["sha-2"]);

  assert.deepEqual(
    summarizeMirrorState({ dirty: false, pendingBlobs: [], online: false, connected: false }),
    { badge: "OFFLINE", pendingCount: 0, hasQueued: false }
  );
  assert.deepEqual(
    summarizeMirrorState({ dirty: true, pendingBlobs: ["sha-2"], online: false, connected: false }),
    { badge: "OFFLINE", pendingCount: 1, hasQueued: true }
  );
  assert.deepEqual(
    summarizeMirrorState({ dirty: false, pendingBlobs: ["sha-2"], online: true, connected: true }),
    { badge: "QUEUED", pendingCount: 1, hasQueued: true }
  );
  assert.deepEqual(
    summarizeMirrorState({ dirty: false, pendingBlobs: [], online: true, connected: false }),
    { badge: "RE-AUTH", pendingCount: 0, hasQueued: false }
  );
  assert.deepEqual(
    summarizeMirrorState({ dirty: false, pendingBlobs: [], online: true, connected: true }),
    { badge: "SYNCED", pendingCount: 0, hasQueued: false }
  );
});

test("teleprompter helpers clamp settings, parse cues, and compute progress/clock", () => {
  assert.equal(clampTeleprompterSpeed(0), 10);
  assert.equal(clampTeleprompterSpeed(999), 220);
  assert.equal(clampTeleprompterSpeed(Number.NaN), 55);
  assert.equal(clampTeleprompterSize(0), 1);
  assert.equal(clampTeleprompterSize(9), 5);
  assert.equal(clampTeleprompterSize(undefined), 3);

  const blocks = buildTeleprompterBlocks({
    hook: "Stop scrolling.\n\n[B-ROLL] Fast cut",
    script: "## Beat 1\n[00:00] Intro\nHello builders.",
    includeHook: true,
  });
  assert.deepEqual(blocks, [
    { kind: "section", text: "HOOK" },
    { kind: "line", text: "Stop scrolling." },
    { kind: "cue", text: "[B-ROLL] Fast cut" },
    { kind: "section", text: "SCRIPT" },
    { kind: "cue", text: "Beat 1" },
    { kind: "cue", text: "[00:00] Intro" },
    { kind: "line", text: "Hello builders." },
  ]);

  const noHook = buildTeleprompterBlocks({
    hook: "Skip me",
    script: "Only script line",
    includeHook: false,
  });
  assert.deepEqual(noHook, [{ kind: "line", text: "Only script line" }]);
  assert.deepEqual(buildTeleprompterBlocks({ hook: "  ", script: "\n" }), []);

  assert.equal(computeScrollProgress(0, 500, 500), 0);
  assert.equal(computeScrollProgress(0, 1000, 200), 0);
  assert.equal(computeScrollProgress(400, 1000, 200), 50);
  assert.equal(computeScrollProgress(950, 1000, 200), 100);

  assert.equal(estimateRemainingSeconds(0, 500, 500, 55), 0);
  assert.equal(estimateRemainingSeconds(400, 1000, 200, 50), 8);
  assert.equal(estimateRemainingSeconds(400, 1000, 200, 0), 0);
  assert.equal(estimateRemainingSeconds(850, 1000, 200, 50), 0);

  assert.equal(formatPromptClock(0), "0:00");
  assert.equal(formatPromptClock(65), "1:05");
  assert.equal(formatPromptClock(-4), "0:00");
});
