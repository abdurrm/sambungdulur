/**
 * Local persistence in IndexedDB. The original site keeps guest trees in sessionStorage
 * (lost when the tab closes); here the working tree and its photos survive reloads and
 * browser restarts, and never leave the device.
 */
import type { TreeDoc } from '../model/types';

const DB_NAME = 'sambungdulur';
const DB_VERSION = 1;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      if (!db.objectStoreNames.contains('media')) db.createObjectStore('media');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    const req = fn(s);
    t.oncomplete = () => {
      db.close();
      resolve(req ? (req.result as T) : undefined);
    };
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export async function saveDoc(doc: TreeDoc): Promise<void> {
  await tx('kv', 'readwrite', (s) => s.put(doc, 'current'));
}

export async function loadDoc(): Promise<TreeDoc | undefined> {
  return tx<TreeDoc>('kv', 'readonly', (s) => s.get('current'));
}

export async function putMedia(id: string, blob: Blob): Promise<void> {
  await tx('media', 'readwrite', (s) => s.put(blob, id));
}

/** One durable transaction for a reviewed import and its private original source. */
export async function saveDocWithMedia(doc: TreeDoc, id: string, blob: Blob): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(['kv', 'media'], 'readwrite');
    transaction.objectStore('kv').put(doc, 'current');
    transaction.objectStore('media').put(blob, id);
    transaction.oncomplete = () => { db.close(); resolve(); };
    transaction.onerror = transaction.onabort = () => { db.close(); reject(transaction.error); };
  });
}

export async function getMedia(id: string): Promise<Blob | undefined> {
  return tx<Blob>('media', 'readonly', (s) => s.get(id));
}

export async function allMediaKeys(): Promise<string[]> {
  return ((await tx<IDBValidKey[]>('media', 'readonly', (s) => s.getAllKeys())) ?? []).map(String);
}

export async function deleteMedia(id: string): Promise<void> {
  await tx('media', 'readwrite', (s) => s.delete(id));
}

/** The tree that was open before the current one: one recovery copy, kept with its media. */
export interface PreviousTree {
  doc: TreeDoc;
  /** It had changes that were not in a .sambung file yet. */
  dirty: boolean;
  at: number;
}

/** Media of the recovery copy live in the same store under this prefix (tree media ids never contain "/"). */
const PREV = 'prev/';

/** Runs `work` with every stored media item in one transaction: all of it is stored, or nothing changes. */
async function mediaTransaction(work: (kv: IDBObjectStore, media: IDBObjectStore, items: [string, Blob][]) => void): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const t = db.transaction(['kv', 'media'], 'readwrite');
    let failure: unknown;
    const media = t.objectStore('media');
    const keys = media.getAllKeys();
    const values = media.getAll();
    values.onsuccess = () => {
      try {
        work(t.objectStore('kv'), media, keys.result.map((k, i) => [String(k), values.result[i] as Blob]));
      } catch (e) {
        failure = e;
        t.abort();
      }
    };
    t.oncomplete = () => { db.close(); resolve(); };
    t.onabort = () => { db.close(); reject(failure ?? t.error ?? new Error('Storage transaction aborted')); };
  });
}

/** Swap in another tree. With `previous`, the outgoing tree and its media become the recovery copy. */
export async function replaceTree(doc: TreeDoc, media: Map<string, Blob>, previous?: PreviousTree): Promise<void> {
  await mediaTransaction((kv, store, items) => {
    for (const [key] of items) if (previous || !key.startsWith(PREV)) store.delete(key);
    if (previous) {
      for (const [key, blob] of items) if (!key.startsWith(PREV)) store.put(blob, PREV + key);
      kv.put(previous, 'previous');
    }
    for (const [id, blob] of media) store.put(blob, id);
    kv.put(doc, 'current');
  });
}

export async function loadPrevious(): Promise<PreviousTree | undefined> {
  return tx<PreviousTree>('kv', 'readonly', (s) => s.get('previous'));
}

/** Bring the recovery copy back; the tree on screen takes its place, so restoring can itself be undone. */
export async function swapPrevious(current: PreviousTree): Promise<PreviousTree | undefined> {
  const previous = await loadPrevious();
  if (!previous) return undefined;
  await mediaTransaction((kv, store, items) => {
    store.clear();
    for (const [key, blob] of items) store.put(blob, key.startsWith(PREV) ? key.slice(PREV.length) : PREV + key);
    kv.put(previous.doc, 'current');
    kv.put(current, 'previous');
  });
  return previous;
}
