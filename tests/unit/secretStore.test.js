import { describe, expect, test } from 'vitest';
import { webcrypto } from 'node:crypto';
import { isSealed, openFields, openSecret, sealFields, sealSecret } from '../../src/shared/secretStore.js';

const deps = async () => ({
  subtle: webcrypto.subtle,
  crypto: webcrypto,
  key: await webcrypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']),
});

describe('secretStore', () => {
  test('seal/open round-trips and never stores plain text', async () => {
    const d = await deps();
    const sealed = await sealSecret('AIzaSuperSecretKey', d);
    expect(isSealed(sealed)).toBe(true);
    expect(JSON.stringify(sealed)).not.toContain('AIzaSuperSecretKey');
    expect(await openSecret(sealed, d)).toBe('AIzaSuperSecretKey');
  });

  test('each seal uses a fresh IV', async () => {
    const d = await deps();
    const a = await sealSecret('same', d);
    const b = await sealSecret('same', d);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ct).not.toBe(b.ct);
  });

  test('empty secrets stay empty', async () => {
    const d = await deps();
    expect(await sealSecret('', d)).toBe('');
    expect(await openSecret('', d)).toBe('');
  });

  test('legacy plain-text values are readable and flagged for upgrade', async () => {
    const d = await deps();
    const { value, hadPlaintext } = await openFields({ apiKey: 'legacy', model: 'x' }, ['apiKey'], d);
    expect(value).toEqual({ apiKey: 'legacy', model: 'x' });
    expect(hadPlaintext).toBe(true);
  });

  test('sealFields only touches the named fields', async () => {
    const d = await deps();
    const sealed = await sealFields({ apiKey: 'k', model: 'gemini' }, ['apiKey'], d);
    expect(sealed.model).toBe('gemini');
    expect(isSealed(sealed.apiKey)).toBe(true);
    const { value, hadPlaintext } = await openFields(sealed, ['apiKey'], d);
    expect(value.apiKey).toBe('k');
    expect(hadPlaintext).toBe(false);
  });

  test('a value sealed with another key opens as empty instead of throwing', async () => {
    const sealed = await sealSecret('x', await deps());
    expect(await openSecret(sealed, await deps())).toBe('');
  });

  test('tampered ciphertext is rejected', async () => {
    const d = await deps();
    const sealed = await sealSecret('secret', d);
    const bytes = Buffer.from(sealed.ct, 'base64');
    bytes[0] ^= 0xff;
    expect(await openSecret({ ...sealed, ct: bytes.toString('base64') }, d)).toBe('');
  });
});
