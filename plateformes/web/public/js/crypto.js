// Vault encryption, in the browser (WebCrypto, no library).
// The same file loads in Node (tests): it only uses `globalThis.crypto` and the standard streams.
//
// Password ──PBKDF2-SHA256 (salt, iterations)──► material ──HKDF──┬─► access key (sent to the server)
//                                                                 └─► wrapping key (stays here)
// Recovery key (32 random bytes) ────────────────────────HKDF────┬─► recovery access key
//                                                                 └─► recovery wrapping key
// Vault key (32 random bytes): wrapped twice (AES-GCM), by each wrapping key.
// Vault: JSON ─gzip─► AES-GCM (vault key, associated data: the username).

const subtle = globalThis.crypto.subtle;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const DEFAULT_DERIVATION = Object.freeze({ algo: "PBKDF2-SHA256", iterations: 600000 });
export const MIN_ITERATIONS = 600000;   // the server cannot ask for a weaker derivation
export const MIN_PASSWORD_LENGTH = 12;
const VAULT_FORMAT = 1;
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // Crockford base32: no I, L, O or U

export class CryptoError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

// --- Bytes and text ----------------------------------------------------------------------------

export function randomBytes(n) {
  return globalThis.crypto.getRandomValues(new Uint8Array(n));
}

export function toB64url(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromB64url(text) {
  if (typeof text !== "string" || !/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) {
    throw new CryptoError("format_invalide");
  }
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/") + "==".slice(0, (4 - (text.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) {
    out.set(p, i);
    i += p.length;
  }
  return out;
}

// --- Derivation --------------------------------------------------------------------------------

/** Access key (text, for the server) and wrapping key (CryptoKey, non-extractable) from a secret material. */
export async function deriveKeys(material) {
  const base = await subtle.importKey("raw", material, "HKDF", false, ["deriveBits", "deriveKey"]);
  const param = (info) => ({ name: "HKDF", hash: "SHA-256", salt: encoder.encode("piston-web-v1"), info: encoder.encode(info) });
  const access = new Uint8Array(await subtle.deriveBits(param("acces"), base, 256));
  const wrappingKey = await subtle.deriveKey(param("enveloppe"), base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  return { acces: toB64url(access), enveloppe: wrappingKey };
}

/** The same keys, from a password and the account's derivation parameters. */
export async function deriveFromPassword(password, derivationParams) {
  if (!derivationParams || derivationParams.algo !== "PBKDF2-SHA256" || !Number.isInteger(derivationParams.iterations)
      || derivationParams.iterations < MIN_ITERATIONS || typeof derivationParams.sel !== "string") {
    throw new CryptoError("derivation_inconnue");
  }
  const base = await subtle.importKey("raw", encoder.encode(password.normalize("NFC")), "PBKDF2", false, ["deriveBits"]);
  const bits = await subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: fromB64url(derivationParams.sel), iterations: derivationParams.iterations },
    base,
    256,
  );
  return deriveKeys(new Uint8Array(bits));
}

export function newDerivation() {
  return { ...DEFAULT_DERIVATION, sel: toB64url(randomBytes(16)) };
}

const COMMON = /^(?:motdepasse|password|passwort|azertyuiop|qwertyuiop|qwertzuiop|iloveyou|bienvenue)[\d\p{P}\p{S}\s]*$/u;
const SEQUENCES = ["01234567890123456789012345678901234567890", "abcdefghijklmnopqrstuvwxyz"];

/** Long enough but guessed at once: few characters, a pattern repeated, a sequence, a common word, the username. */
function isWeak(password, username) {
  const text = password.normalize("NFC").toLowerCase();
  return new Set(text).size < 5
    || /^(.{1,6})\1+$/u.test(text)
    || SEQUENCES.some((s) => s.includes(text) || [...s].reverse().join("").includes(text))
    || COMMON.test(text)
    || (username.length >= 4 && text.includes(username) && text.length - username.length < 6);
}

export function checkPassword(password, username = "") {
  if (typeof password !== "string" || [...password].length < MIN_PASSWORD_LENGTH) {
    throw new CryptoError("mot_de_passe_court");
  }
  if (isWeak(password, username)) throw new CryptoError("mot_de_passe_faible");
}

// --- Envelopes (the vault key, encrypted) ------------------------------------------------------

export async function wrap(key, bytes, context) {
  const nonce = randomBytes(12);
  const figure = await subtle.encrypt({ name: "AES-GCM", iv: nonce, additionalData: encoder.encode(context) }, key, bytes);
  return toB64url(concat(nonce, new Uint8Array(figure)));
}

export async function unwrap(key, text, context) {
  const bytes = fromB64url(text);
  try {
    const plain = await subtle.decrypt(
      { name: "AES-GCM", iv: bytes.subarray(0, 12), additionalData: encoder.encode(context) },
      key,
      bytes.subarray(12),
    );
    return new Uint8Array(plain);
  } catch {
    throw new CryptoError("cle_incorrecte");
  }
}

// --- The vault ---------------------------------------------------------------------------------

export function importVaultKey(rawKey) {
  return subtle.importKey("raw", rawKey, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

async function transform(bytes, flux) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(flux)).arrayBuffer());
}

export async function encryptVault(key, username, data) {
  const compressed = await transform(encoder.encode(JSON.stringify(data)), new CompressionStream("gzip"));
  const nonce = randomBytes(12);
  const figure = await subtle.encrypt({ name: "AES-GCM", iv: nonce, additionalData: encoder.encode("coffre|" + username) }, key, compressed);
  return toB64url(concat(Uint8Array.of(VAULT_FORMAT), nonce, new Uint8Array(figure)));
}

export async function decryptVault(key, username, text) {
  const bytes = fromB64url(text);
  if (bytes[0] !== VAULT_FORMAT) throw new CryptoError("format_inconnu");
  let compressed;
  try {
    compressed = await subtle.decrypt(
      { name: "AES-GCM", iv: bytes.subarray(1, 13), additionalData: encoder.encode("coffre|" + username) },
      key,
      bytes.subarray(13),
    );
  } catch {
    throw new CryptoError("coffre_illisible");
  }
  return JSON.parse(decoder.decode(await transform(new Uint8Array(compressed), new DecompressionStream("gzip"))));
}

// --- The recovery key, readable by a person ----------------------------------------------------

/** 32 bytes → 52 base32 characters, in groups of four: « 7KQ2-MD9X-… ». */
export function formatRecoveryKey(bytes) {
  let bits = 0;
  let value = 0;
  let text = "";
  for (const o of bytes) {
    value = ((value << 8) | o) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      text += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) text += ALPHABET[(value << (5 - bits)) & 31];
  return text.match(/.{1,4}/g).join("-");
}

/** The reverse, lenient: lowercase, spaces, hyphens, O for 0, I and L for 1. */
export function readRecoveryKey(input) {
  const text = String(input).toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  if (text.length !== 52) throw new CryptoError("cle_recuperation_invalide");
  const bytes = new Uint8Array(32);
  let bits = 0;
  let value = 0;
  let i = 0;
  for (const c of text) {
    const v = ALPHABET.indexOf(c);
    if (v < 0) throw new CryptoError("cle_recuperation_invalide");
    value = ((value << 5) | v) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      if (i < 32) bytes[i++] = (value >>> (bits - 8)) & 0xff;
      bits -= 8;
    }
  }
  return bytes;
}
