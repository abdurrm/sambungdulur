import { describe, expect, it } from 'vitest';
import { decrypt, encrypt, isEncrypted, WrongPassword } from '../../src/io/encrypted';
import { buildSambung, isSambung, parseSambung } from '../../src/io/sambungFile';
import { createDefaultTree } from '../../src/model/defaultTree';

const PASSWORD = 'kata sandi keluarga é';
const zip = buildSambung({ ...createDefaultTree(), title: 'Rahasia' }, new Map());

describe('backups with a password', () => {
  it('opens with the password and gives back every byte', async () => {
    const file = await encrypt(zip, PASSWORD);
    expect(isEncrypted(file)).toBe(true);
    expect(isEncrypted(zip)).toBe(false);
    expect(isSambung(file)).toBe(false);
    const back = await decrypt(file, PASSWORD);
    expect(Buffer.from(back).equals(Buffer.from(zip))).toBe(true);
    expect(parseSambung(back).doc.title).toBe('Rahasia');
    // The same letters typed on a keyboard that sends accents separately.
    expect((await decrypt(file, PASSWORD.normalize('NFD'))).length).toBe(zip.length);
  });
  it('is different every time, so equal backups cannot be recognised', async () => {
    const [a, b] = await Promise.all([encrypt(zip, PASSWORD), encrypt(zip, PASSWORD)]);
    expect(Buffer.from(a.slice(6, 22)).equals(Buffer.from(b.slice(6, 22)))).toBe(false);
    expect(Buffer.from(a.slice(38)).equals(Buffer.from(b.slice(38)))).toBe(false);
  });
  it('refuses a wrong password and any changed byte, header included', async () => {
    const file = await encrypt(zip, PASSWORD);
    await expect(decrypt(file, 'salah sandi')).rejects.toBeInstanceOf(WrongPassword);
    for (const at of [8, 25, 30, 40, file.length - 1]) {
      const bad = file.slice();
      bad[at] ^= 1;
      await expect(decrypt(bad, PASSWORD), `byte ${at}`).rejects.toBeInstanceOf(WrongPassword);
    }
    await expect(decrypt(file.slice(0, 20), PASSWORD)).rejects.toBeInstanceOf(WrongPassword);
  });
  it('does not work for minutes on a made-up iteration count', async () => {
    const file = await encrypt(zip, PASSWORD);
    new DataView(file.buffer).setUint32(22, 0xffffffff);
    const start = Date.now();
    await expect(decrypt(file, PASSWORD)).rejects.toBeInstanceOf(WrongPassword);
    expect(Date.now() - start).toBeLessThan(1000);
  });
  it('says so when the file comes from a newer version', async () => {
    const file = await encrypt(zip, PASSWORD);
    file[5] = 2;
    expect(isEncrypted(file)).toBe(true);
    await expect(decrypt(file, PASSWORD)).rejects.toThrow(/newer version/);
  });
});
