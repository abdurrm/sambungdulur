/**
 * A backup with a password: a small header, then the .sambung ZIP encrypted as one block.
 *
 *   "SDENC" 0x01 | salt (16) | PBKDF2 iterations (uint32, big endian) | IV (12) | AES-256-GCM ciphertext + tag
 *
 * The key comes from the password with PBKDF2-SHA-256. The header is authenticated together with the content, so
 * a changed file never opens. A forgotten password cannot be recovered.
 */
import { t } from '../i18n';

const MAGIC = [0x53, 0x44, 0x45, 0x4e, 0x43, 0x01];
const SALT_AT = MAGIC.length;
const ITERATIONS_AT = SALT_AT + 16;
const IV_AT = ITERATIONS_AT + 4;
const HEADER = IV_AT + 12;
const TAG = 16;
const ITERATIONS = 600_000;
/** A made-up file must not be able to keep the browser busy for minutes. */
const MAX_ITERATIONS = 10_000_000;

/** AES-GCM cannot tell a wrong password from a damaged file, so the message has to name both. */
export class WrongPassword extends Error {}

const startsWith = (bytes: Uint8Array, magic: number[]) => magic.every((b, i) => bytes[i] === b);
/** Any version of the format, so that a file from a newer app gets a clear message. */
export const isEncrypted = (bytes: Uint8Array): boolean => startsWith(bytes, MAGIC.slice(0, -1));

async function keyFor(password: string, header: Uint8Array): Promise<CryptoKey> {
  const iterations = new DataView(header.buffer, header.byteOffset).getUint32(ITERATIONS_AT);
  if (iterations < 1 || iterations > MAX_ITERATIONS) throw new WrongPassword();
  // The same password can reach us composed or decomposed, depending on the keyboard.
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: header.slice(SALT_AT, ITERATIONS_AT), iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}
const cipher = (header: Uint8Array) => ({ name: 'AES-GCM', iv: header.slice(IV_AT, HEADER), additionalData: header.slice() });

export async function encrypt(content: Uint8Array, password: string): Promise<Uint8Array> {
  const header = new Uint8Array(HEADER);
  crypto.getRandomValues(header);
  header.set(MAGIC);
  new DataView(header.buffer).setUint32(ITERATIONS_AT, ITERATIONS);
  const body = new Uint8Array(await crypto.subtle.encrypt(cipher(header), await keyFor(password, header), content as BufferSource));
  const out = new Uint8Array(HEADER + body.length);
  out.set(header);
  out.set(body, HEADER);
  return out;
}

export async function decrypt(file: Uint8Array, password: string): Promise<Uint8Array> {
  if (!startsWith(file, MAGIC)) throw new Error(t('errEncryptedNewer'));
  if (file.length < HEADER + TAG) throw new WrongPassword();
  const header = file.slice(0, HEADER);
  const key = await keyFor(password, header);
  try {
    return new Uint8Array(await crypto.subtle.decrypt(cipher(header), key, file.slice(HEADER)));
  } catch {
    throw new WrongPassword();
  }
}
