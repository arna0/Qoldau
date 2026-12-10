// Persists side-panel settings objects whose secret fields are sealed with
// shared/secretStore.js. Writes per storage key are serialised so the latest
// save always wins, and legacy plain-text secrets are upgraded on first read.

import { openFields, sealFields } from '../shared/secretStore.js';

export function createSecureSettingsStore({ onLog = () => {}, storage = globalThis.chrome?.storage?.local } = {}) {
  const queues = new Map();

  function persist(storageKey, value, fields) {
    const prev = queues.get(storageKey) || Promise.resolve();
    const next = prev
      .then(() => sealFields(value, fields))
      .then((sealed) => storage.set({ [storageKey]: sealed }))
      .catch((err) => onLog('ERR', `Could not save settings securely: ${err?.message || err}`));
    queues.set(storageKey, next);
    return next;
  }

  async function restore(storageKey, fields) {
    const stored = await storage.get(storageKey);
    const raw = stored?.[storageKey];
    if (!raw) return null;
    const { value, hadPlaintext } = await openFields(raw, fields);
    if (hadPlaintext) {
      persist(storageKey, value, fields);
      onLog('SYS', 'Upgraded saved credentials to encrypted storage.');
    }
    return value;
  }

  return { persist, restore };
}
