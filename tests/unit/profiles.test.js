import { describe, expect, test } from 'vitest';
import { PROFILE_KEYS, createProfileStore } from '../../src/shared/profiles.js';

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    get: async (keys) => {
      const list = Array.isArray(keys) ? keys : [keys];
      return Object.fromEntries(list.filter((k) => k in data).map((k) => [k, data[k]]));
    },
    set: async (obj) => Object.assign(data, obj),
    remove: async (keys) => [].concat(keys).forEach((k) => delete data[k]),
  };
}

describe('profile store', () => {
  test('starts with a single Default profile', async () => {
    const store = createProfileStore({ storage: memoryStorage() });
    expect(await store.list()).toMatchObject({ activeId: 'default', profiles: [{ id: 'default', name: 'Default' }] });
  });

  test('switching swaps per-person keys and keeps shared keys', async () => {
    const storage = memoryStorage({ qoldauDwellMs: 1500, qoldauVoiceLang: 'ru-RU', qoldauAiSettings: { apiKey: 'x' } });
    const store = createProfileStore({ storage });
    const aru = await store.create('Aru');
    await store.switchTo(aru);
    expect(storage.data.qoldauDwellMs).toBeUndefined();
    expect(storage.data.qoldauVoiceLang).toBeUndefined();
    expect(storage.data.qoldauAiSettings).toEqual({ apiKey: 'x' });

    storage.data.qoldauDwellMs = 2200;
    await store.switchTo('default');
    expect(storage.data.qoldauDwellMs).toBe(1500);
    expect(storage.data.qoldauVoiceLang).toBe('ru-RU');

    await store.switchTo(aru);
    expect(storage.data.qoldauDwellMs).toBe(2200);
  });

  test('names are trimmed, capped and default sensibly', async () => {
    const store = createProfileStore({ storage: memoryStorage() });
    const id = await store.create('   ');
    const long = await store.create('x'.repeat(100));
    const { profiles } = await store.list();
    expect(profiles.find((p) => p.id === id).name).toBe('Profile 2');
    expect(profiles.find((p) => p.id === long).name).toHaveLength(40);
    await store.rename(id, '  Dana  ');
    expect((await store.list()).profiles.find((p) => p.id === id).name).toBe('Dana');
  });

  test('the active or last profile cannot be removed', async () => {
    const store = createProfileStore({ storage: memoryStorage() });
    expect(await store.remove('default')).toBe(false);
    const b = await store.create('B');
    expect(await store.remove('default')).toBe(false);
    expect(await store.remove(b)).toBe(true);
  });

  test('profile keys never include shared credentials or the safety log', () => {
    for (const key of ['qoldauAiSettings', 'qoldauSafetySettings', 'qoldauSafetyLog', 'qoldauProfiles']) {
      expect(PROFILE_KEYS).not.toContain(key);
    }
  });
});
