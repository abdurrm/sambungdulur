import { describe, expect, it } from 'vitest';
import { fingerprint, fromBase64, newOwnerKey, seal, toBase64, unseal } from '../../src/io/sealed';

const NIK = '0000000000000001';

describe('NIK for the owner only', () => {
  it('can be read by the owner and nobody else', async () => {
    const owner = await newOwnerKey();
    const box = await seal(NIK, 'budi', owner.public);
    expect(await unseal(box, 'budi', owner.secret)).toBe(NIK);
    expect(await unseal(box, 'budi', (await newOwnerKey()).secret)).toBeNull();
    // Moved to another person, or changed.
    expect(await unseal(box, 'siti', owner.secret)).toBeNull();
    for (const at of [0, 5, 1110, 1125]) {
      const bytes = fromBase64(box);
      bytes[at] ^= 1;
      expect(await unseal(toBase64(bytes), 'budi', owner.secret)).toBeNull();
    }
    expect(await unseal('x', 'budi', owner.secret)).toBeNull();
  });
  it('looks different every time and says nothing about its length', async () => {
    const owner = await newOwnerKey();
    const boxes = [await seal(NIK, 'budi', owner.public), await seal(NIK, 'budi', owner.public), await seal('1', 'budi', owner.public)];
    expect(new Set(boxes).size).toBe(3);
    expect(new Set(boxes.map((b) => b.length)).size).toBe(1);
  });
  it('recognises the owner key by its fingerprint', async () => {
    const [a, b] = [await newOwnerKey(), await newOwnerKey()];
    expect(await fingerprint(a.public)).toMatch(/^[\w-]{22}$/);
    expect(await fingerprint(a.public)).toBe(await fingerprint(a.public));
    expect(await fingerprint(a.public)).not.toBe(await fingerprint(b.public));
    expect(JSON.stringify(a.public)).not.toContain(a.secret);
  });
});
