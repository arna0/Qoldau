import { expect, test } from 'vitest';
import { createSecureSettingsStore } from '../../src/sidepanel/secureSettings.js';

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    get: async (key) => (key in data ? { [key]: data[key] } : {}),
    set: async (obj) => Object.assign(data, obj),
  };
}

test('persist seals secret fields and restore opens them', async () => {
  const storage = memoryStorage();
  const store = createSecureSettingsStore({ storage });
  await store.persist('ai', { apiKey: 'AIzaSecret', model: 'm' }, ['apiKey']);
  expect(JSON.stringify(storage.data)).not.toContain('AIzaSecret');
  expect(await store.restore('ai', ['apiKey'])).toEqual({ apiKey: 'AIzaSecret', model: 'm' });
});

test('legacy plain-text secrets are upgraded on first read', async () => {
  const storage = memoryStorage({ ai: { apiKey: 'legacyKey', model: 'm' } });
  const logs = [];
  const store = createSecureSettingsStore({ storage, onLog: (k, m) => logs.push(m) });
  expect((await store.restore('ai', ['apiKey'])).apiKey).toBe('legacyKey');
  await new Promise((r) => setTimeout(r, 20));
  expect(storage.data.ai.apiKey.ct).toBeTypeOf('string');
  expect(logs.join(' ')).toContain('Upgraded');
});

test('writes are serialised so the last save wins', async () => {
  const storage = memoryStorage();
  const store = createSecureSettingsStore({ storage });
  store.persist('s', { token: 'first' }, ['token']);
  await store.persist('s', { token: 'second' }, ['token']);
  expect((await store.restore('s', ['token'])).token).toBe('second');
});

test('missing settings restore as null', async () => {
  const store = createSecureSettingsStore({ storage: memoryStorage() });
  expect(await store.restore('nothing', ['x'])).toBeNull();
});
