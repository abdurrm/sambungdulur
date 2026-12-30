/**
 * NIK that a relative fills in, readable only by the owner of the tree (docs/adr/0007).
 *
 * The owner has a key pair: ML-KEM-768 together with X25519 (X-Wing), so it holds when either of the two is
 * broken, also by a future quantum computer. Each NIK is encrypted with AES-256-GCM under a fresh shared secret,
 * and tied to the person it belongs to.
 *
 *   box = 0x01 | KEM ciphertext (1120) | AES-GCM ciphertext + tag
 *
 * Only loaded when needed: the library is not part of the start of the app.
 */
import { t } from '../i18n';

const kem = () => import('@noble/post-quantum/hybrid.js').then((m) => m.ml_kem768_x25519);
const VERSION = 1;
const CIPHERTEXT = 1120;
/** Every box holds the same number of characters, so its length says nothing. */
const LENGTH = 32;

export const toBase64 = (bytes: Uint8Array): string => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
export const fromBase64 = (text: string): Uint8Array => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export interface OwnerKey {
  /** Kept on the owner's device and in their full backups; never in a shared file. */
  secret: string;
  public: string;
}

export async function newOwnerKey(): Promise<OwnerKey> {
  const seed = crypto.getRandomValues(new Uint8Array(32));
  return { secret: toBase64(seed), public: toBase64((await kem()).keygen(seed).publicKey) };
}

/**
 * Goes into the invitation link. Everyone who may write to the shared file could put another key in it; with this
 * a relative's app notices, and does not send a NIK to somebody else.
 */
export async function fingerprint(publicKey: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', fromBase64(publicKey) as BufferSource));
  return toBase64(hash.slice(0, 16)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function cipher(shared: Uint8Array, person: string) {
  const key = await crypto.subtle.importKey('raw', shared as BufferSource, 'AES-GCM', false, ['encrypt', 'decrypt']);
  // The key is used once, so a fixed IV is safe.
  return { key, params: { name: 'AES-GCM', iv: new Uint8Array(12), additionalData: new TextEncoder().encode(`sambungdulur nik ${person}`) } };
}

/** `person`: uid of the person the number belongs to. */
export async function seal(nik: string, person: string, publicKey: string): Promise<string> {
  const { cipherText, sharedSecret } = (await kem()).encapsulate(fromBase64(publicKey));
  const { key, params } = await cipher(sharedSecret, person);
  const body = new Uint8Array(await crypto.subtle.encrypt(params, key, new TextEncoder().encode(nik.padEnd(LENGTH))));
  const box = new Uint8Array(1 + CIPHERTEXT + body.length);
  box[0] = VERSION;
  box.set(cipherText, 1);
  box.set(body, 1 + CIPHERTEXT);
  return toBase64(box);
}

/** Null when it cannot be read: another key, a changed box, or a box moved to somebody else. Throws when the library cannot be loaded. */
export async function unseal(box: string, person: string, secret: string): Promise<string | null> {
  const x = await kem().catch(() => {
    throw new Error(t('shErrLoad'));
  });
  try {
    const bytes = fromBase64(box);
    if (bytes[0] !== VERSION) return null;
    const shared = x.decapsulate(bytes.slice(1, 1 + CIPHERTEXT), x.keygen(fromBase64(secret)).secretKey);
    const { key, params } = await cipher(shared, person);
    return new TextDecoder().decode(await crypto.subtle.decrypt(params, key, bytes.slice(1 + CIPHERTEXT))).trim();
  } catch {
    return null;
  }
}
