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
