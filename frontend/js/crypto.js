// Client-side zero-knowledge encryption using Web Crypto API:
// PBKDF2-SHA256 (310,000 iterations) + AES-256-GCM.
// Binary format for encrypted blobs: "OBV1" (4 bytes) | iv (12 bytes) | ciphertext+tag.

const PBKDF2_ITERATIONS = 310_000;
const MAGIC_BYTES = new Uint8Array([0x4f, 0x42, 0x56, 0x31]); // "OBV1"
const VERIFIER_PLAINTEXT = "obsidian-studio-vault-ok-v1";

function getSubtle() {
  if (!globalThis.crypto || !globalThis.crypto.subtle) {
    throw new Error("Web Crypto API unavailable (requires HTTPS or localhost)");
  }
  return globalThis.crypto.subtle;
}

export function bytesToBase64(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < arr.length; i += chunk) {
    binary += String.fromCharCode(...arr.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(b64) {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export async function sha256Hex(buffer) {
  const digest = await getSubtle().digest("SHA-256", buffer);
  const view = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < view.length; i += 1) {
    hex += view[i].toString(16).padStart(2, "0");
  }
  return hex;
}

export function randomBytes(len) {
  const out = new Uint8Array(len);
  globalThis.crypto.getRandomValues(out);
  return out;
}

export async function deriveVaultKey(passphrase, saltBytes) {
  const subtle = getSubtle();
  const encoder = new TextEncoder();
  const baseKey = await subtle.importKey(
    "raw",
    encoder.encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: saltBytes,
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function encryptJson(key, saltB64, data) {
  const subtle = getSubtle();
  const iv = randomBytes(12);
  const encoded = new TextEncoder().encode(JSON.stringify(data));
  const ct = await subtle.encrypt({ name: "AES-GCM", iv }, key, encoded);
  return {
    alg: "AES-256-GCM",
    kdf: "PBKDF2-SHA256",
    iter: PBKDF2_ITERATIONS,
    salt: saltB64,
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(ct)),
  };
}

export async function decryptJson(key, envelope) {
  const subtle = getSubtle();
  const iv = base64ToBytes(envelope.iv);
  const ct = base64ToBytes(envelope.ct);
  const plain = await subtle.decrypt({ name: "AES-GCM", iv }, key, ct);
  return JSON.parse(new TextDecoder().decode(plain));
}

export async function encryptBlobBytes(key, arrayBuffer) {
  const subtle = getSubtle();
  const iv = randomBytes(12);
  const ct = new Uint8Array(
    await subtle.encrypt({ name: "AES-GCM", iv }, key, arrayBuffer)
  );
  const out = new Uint8Array(MAGIC_BYTES.length + iv.length + ct.length);
  out.set(MAGIC_BYTES, 0);
  out.set(iv, MAGIC_BYTES.length);
  out.set(ct, MAGIC_BYTES.length + iv.length);
  return out.buffer;
}

export function isEncryptedBlobBytes(arrayBuffer) {
  const view = new Uint8Array(arrayBuffer);
  if (view.length < MAGIC_BYTES.length + 12 + 16) return false;
  for (let i = 0; i < MAGIC_BYTES.length; i += 1) {
    if (view[i] !== MAGIC_BYTES[i]) return false;
  }
  return true;
}

export async function decryptBlobBytes(key, arrayBuffer) {
  const subtle = getSubtle();
  const view = new Uint8Array(arrayBuffer);
  if (!isEncryptedBlobBytes(arrayBuffer)) {
    throw new Error("Invalid OBV1 encrypted blob header");
  }
  const iv = view.subarray(4, 16);
  const ct = view.subarray(16);
  return subtle.decrypt({ name: "AES-GCM", iv }, key, ct);
}

export async function createVaultVerifier(passphrase) {
  if ([...String(passphrase || "")].length < 6) {
    throw new Error("Vault passphrase must be at least 6 characters");
  }
  const salt = randomBytes(16);
  const saltB64 = bytesToBase64(salt);
  const key = await deriveVaultKey(passphrase, salt);
  const verifier = await encryptJson(key, saltB64, { check: VERIFIER_PLAINTEXT });
  return { key, saltB64, verifier };
}

export async function unlockVaultKey(passphrase, verifierEnvelope) {
  const salt = base64ToBytes(verifierEnvelope.salt);
  const key = await deriveVaultKey(passphrase, salt);
  const decoded = await decryptJson(key, verifierEnvelope);
  if (!decoded || decoded.check !== VERIFIER_PLAINTEXT) {
    throw new Error("Invalid vault passphrase");
  }
  return { key, saltB64: verifierEnvelope.salt };
}
