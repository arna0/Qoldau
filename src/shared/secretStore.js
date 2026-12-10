// Qoldau Secret Store
// ---------------------------------------------------------------------------
// Gemini API keys, Telegram bot tokens and webhook URLs must not sit in
// chrome.storage.local as plain text: that storage is readable by every
// content script (which runs inside arbitrary webpages' renderer processes)
// and is written unencrypted to the Chrome profile on disk.
//
// Secrets are sealed with AES-GCM-256 using a NON-EXTRACTABLE CryptoKey that
// lives only in this extension origin's IndexedDB. Content scripts run in the
// page origin and cannot open that database, and the raw key bytes can never
// be exported, so a copied storage.local entry is useless on its own.
//
// Legacy plain-text values are still read (and re-sealed on the next save), so
// existing users keep their settings after upgrading.

const DB_NAME = 'qoldau-secrets';
const STORE = 'keys';
const KEY_ID = 'master-v1';
const SEALED_VERSION = 1;

let keyPromise = null;

function toBase64(bytes) {
  let bin = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i += 1) bin += String.fromCharCode(arr[i]);
  return btoa(bin);
}

function fromBase64(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function idbRequest(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function openDb(idb) {
  const req = idb.open(DB_NAME, 1);
  req.onupgradeneeded = () => req.result.createObjectStore(STORE);
  return idbRequest(req);
}

/**
 * Returns the persistent non-extractable master key, creating it once.
 * `deps` lets unit tests inject fake IndexedDB / WebCrypto.
 */
export function getMasterKey(deps = {}) {
  if (keyPromise && !deps.fresh) return keyPromise;
  const idb = deps.indexedDB || globalThis.indexedDB;
  const subtle = deps.subtle || globalThis.crypto?.subtle;
  const p = (async () => {
    if (!subtle) throw new Error('WebCrypto is not available.');
    if (!idb) {
      // No persistent store (unit tests / unusual contexts): session-only key.
      return subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    }
    const db = await openDb(idb);
    const existing = await idbRequest(db.transaction(STORE, 'readonly').objectStore(STORE).get(KEY_ID));
    if (existing) return existing;
    const key = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    await idbRequest(db.transaction(STORE, 'readwrite').objectStore(STORE).put(key, KEY_ID));
    return key;
  })();
  if (!deps.fresh) {
    keyPromise = p;
    p.catch(() => {
      keyPromise = null;
    });
  }
  return p;
}

export function isSealed(value) {
  return Boolean(
    value &&
    typeof value === 'object' &&
    value.v === SEALED_VERSION &&
    typeof value.iv === 'string' &&
    typeof value.ct === 'string'
  );
}

export async function sealSecret(plaintext, deps = {}) {
  const text = String(plaintext ?? '');
  if (!text) return '';
  const subtle = deps.subtle || globalThis.crypto.subtle;
  const key = deps.key || (await getMasterKey(deps));
  const iv = (deps.crypto || globalThis.crypto).getRandomValues(new Uint8Array(12));
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text));
  return { v: SEALED_VERSION, iv: toBase64(iv), ct: toBase64(ct) };
}

/** Opens a sealed value. Plain strings (legacy) are returned unchanged. */
export async function openSecret(value, deps = {}) {
  if (typeof value === 'string') return value;
  if (!isSealed(value)) return '';
  const subtle = deps.subtle || globalThis.crypto.subtle;
  const key = deps.key || (await getMasterKey(deps));
  try {
    const pt = await subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(value.iv) }, key, fromBase64(value.ct));
    return new TextDecoder().decode(pt);
  } catch {
    // Key was reset (e.g. site data cleared): the user has to re-enter the secret.
    return '';
  }
}

/** Returns a copy of `obj` with the named fields sealed. */
export async function sealFields(obj, fields, deps = {}) {
  const out = { ...obj };
  for (const field of fields) {
    if (field in out) out[field] = await sealSecret(out[field], deps);
  }
  return out;
}

/** Returns a copy of `obj` with the named fields opened, and whether any was legacy plain text. */
export async function openFields(obj, fields, deps = {}) {
  const out = { ...obj };
  let hadPlaintext = false;
  for (const field of fields) {
    if (!(field in out)) continue;
    if (typeof out[field] === 'string' && out[field]) hadPlaintext = true;
    out[field] = await openSecret(out[field], deps);
  }
  return { value: out, hadPlaintext };
}

export const AI_SECRET_FIELDS = Object.freeze(['apiKey']);
export const SAFETY_SECRET_FIELDS = Object.freeze(['webhookUrl', 'telegramBotToken', 'telegramChatId']);
