/**
 * Local persistence in IndexedDB: several trees with their photos survive reloads and browser restarts, and
 * leave the device only when the user saves a file or saves to their Google Drive.
 *
 *   docs   tree uid -> TreeDoc
 *   trees  tree uid -> TreeInfo (what the list shows, without reading whole trees)
 *   media  "<tree uid>/<media id>" -> Blob; the recovery copy's media are under "prev/"
 *   kv     "active" -> tree uid; "previous" -> PreviousTree
 *
 * Version 1 (up to v1.1) had one tree: kv "current", and media under their bare ids.
 */
import { upgradeTree } from '../gedcom/gedcom';
import type { DriveLink } from '../io/drive';
import type { OwnerKey } from '../io/sealed';
import type { Scope } from '../io/share';
import { newUid } from '../model/ids';
import type { TreeDoc } from '../model/types';

const DB_NAME = 'sambungdulur';
const DB_VERSION = 2;
const PREV = 'prev';

/** What continues "Lengkapi bersama" (io/share.ts). Kept with the tree, and in its full backups, but in no other copy. */
export type ShareState =
  | {
      role: 'owner';
      /** Google Drive id of the shared file. */
      file: string;
      /** Uid of the shared copy. */
      id: string;
      key: OwnerKey;
      scope: Scope;
      /** The shared copy as last reviewed, until it has been brought up to date with the outcome. */
      reviewed?: { doc: TreeDoc; settled: string[] };
    }
  | {
      role: 'helper';
      file: string;
      owner: string;
      /** The owner's public key, checked against the invitation link. */
      key: string;
      /** The shared copy as last seen: what differs from it has not been sent. */
      base: TreeDoc;
      /** NIK that have been sent, by person uid. */
      niks: Record<string, { id: string; nik: string }>;
    };

/** Whether a tree has changes that are in no .sambung file yet, and since when. */
export interface BackupState {
  dirty: boolean;
  unsavedSince?: number;
  /** No reminder before this time. */
  snoozedUntil?: number;
  /** The Google Drive version this tree contains. Gone when the tree is replaced: the new content may not contain it. */
  drive?: DriveLink;
  /** The last backup had a password (never the password itself). */
  locked?: boolean;
  /** The last backup included the original KK documents. */
  originals?: boolean;
  share?: ShareState;
}

export interface TreeInfo extends BackupState {
  uid: string;
  title: string;
  people: number;
  openedAt: number;
}

export interface StoredTree {
  doc: TreeDoc;
  state: BackupState;
}

/** A tree that was replaced or deleted: one recovery copy, kept with its media. */
export interface PreviousTree {
  doc: TreeDoc;
  dirty: boolean;
  locked?: boolean;
  originals?: boolean;
  share?: ShareState;
  at: number;
}

export type MediaBlobs = Map<string, Blob>;

const infoOf = (doc: TreeDoc, state: BackupState, openedAt = Date.now()): TreeInfo => ({
  uid: doc.uid!, title: doc.title, people: doc.order.length, openedAt, dirty: state.dirty, drive: state.drive, locked: state.locked, originals: state.originals, share: state.share,
  ...(state.dirty ? { unsavedSince: state.unsavedSince ?? Date.now(), snoozedUntil: state.snoozedUntil } : {}),
});
const stateOf = ({ uid: _uid, title: _title, people: _people, openedAt: _openedAt, ...state }: TreeInfo): BackupState => state;

/** v1.1 kept these outside the database. */
const OLD_KEYS = { dirty: 'sambungdulur.dirty', since: 'sambungdulur.unsavedSince', snooze: 'sambungdulur.backupSnooze' };

/** Version 1 -> 2, inside the upgrade transaction: everything moves, or nothing does. */
function moveSingleTree(t: IDBTransaction) {
  const kv = t.objectStore('kv');
  const media = t.objectStore('media');
  const current = kv.get('current');
  current.onsuccess = () => {
    const old = current.result as TreeDoc | undefined;
    const doc = old && upgradeTree(old);
    // A photo without its tree is moved as well; nothing is thrown away here.
    const uid = doc?.uid ?? newUid();
    if (doc) {
      const dirty = localStorage.getItem(OLD_KEYS.dirty) === '1';
      const time = (key: string) => Number(localStorage.getItem(key)) || undefined;
      t.objectStore('docs').put(doc, uid);
      t.objectStore('trees').put(infoOf(doc, { dirty, unsavedSince: time(OLD_KEYS.since), snoozedUntil: time(OLD_KEYS.snooze) }), uid);
      kv.put(uid, 'active');
      kv.delete('current');
    }
    const keys = media.getAllKeys();
    keys.onsuccess = () => {
      for (const key of keys.result.map(String).filter((k) => !k.includes('/'))) {
        const blob = media.get(key);
        blob.onsuccess = () => {
          media.put(blob.result, `${uid}/${key}`);
          media.delete(key);
        };
      }
    };
  };
  const previous = kv.get('previous');
  previous.onsuccess = () => {
    if (previous.result) kv.put({ ...previous.result, doc: upgradeTree(previous.result.doc) }, 'previous');
  };
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    let moved = false;
    req.onupgradeneeded = (e) => {
      const db = req.result;
      for (const name of ['kv', 'media', 'docs', 'trees']) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
      if (e.oldVersion === 1) {
        moveSingleTree(req.transaction!);
        moved = true;
      }
    };
    req.onsuccess = () => {
      if (moved) Object.values(OLD_KEYS).forEach((k) => localStorage.removeItem(k));
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  });
}

/**
 * True while the stored data still has the v1.1 layout. A tab that only reads must not move it: a v1.1 tab may
 * still be writing, and could not save any more afterwards.
 */
export async function hasOldLayout(): Promise<boolean> {
  const all = await indexedDB.databases?.().catch(() => []);
  return !!all?.some((d) => d.name === DB_NAME && d.version === 1);
}

type Stores = { docs: IDBObjectStore; trees: IDBObjectStore; media: IDBObjectStore; kv: IDBObjectStore };

/** One transaction over everything: all of `work` is stored, or nothing changes. */
async function run<T>(mode: IDBTransactionMode, work: (s: Stores, done: (value: T) => void) => void): Promise<T | undefined> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(['docs', 'trees', 'media', 'kv'], mode);
    const s = Object.fromEntries(['docs', 'trees', 'media', 'kv'].map((n) => [n, t.objectStore(n)])) as Stores;
    let value: T | undefined;
    let failure: unknown;
    /** An error thrown inside a request callback must roll everything back too. */
    const guard = (fn: () => void) => {
      try {
        fn();
      } catch (e) {
        failure = e;
        t.abort();
      }
    };
    t.oncomplete = () => (db.close(), resolve(value));
    t.onabort = () => (db.close(), reject(failure ?? t.error ?? new Error('Storage transaction aborted')));
    guarded.set(t, guard);
    guard(() => work(s, (v) => (value = v)));
  });
}
const guarded = new WeakMap<IDBTransaction, (fn: () => void) => void>();
function then<T>(req: IDBRequest<T>, fn: (value: T) => void) {
  req.onsuccess = () => guarded.get(req.transaction!)!(() => fn(req.result));
}

/** Writes happen in the order they were asked for, although each opens its own connection. */
let queue: Promise<unknown> = Promise.resolve();
function write<T>(work: (s: Stores, done: (value: T) => void) => void): Promise<T | undefined> {
  const next = queue.then(() => run('readwrite', work));
  queue = next.catch(() => undefined);
  return next;
}

const range = (prefix: string) => IDBKeyRange.bound(`${prefix}/`, `${prefix}/\uffff`);

/** Move all media under one prefix to another (or drop them). */
function moveMedia(media: IDBObjectStore, from: string, to: string | null, after: () => void) {
  then(media.getAllKeys(range(from)), (keys) => {
    then(media.getAll(range(from)), (blobs) => {
      media.delete(range(from));
      if (to) keys.forEach((k, i) => media.put(blobs[i], `${to}/${String(k).slice(from.length + 1)}`));
      after();
    });
  });
}

function putTree(s: Stores, tree: StoredTree, media?: MediaBlobs) {
  const uid = tree.doc.uid!;
  for (const [id, blob] of media ?? []) s.media.put(blob, `${uid}/${id}`);
  s.trees.put(infoOf(tree.doc, tree.state), uid);
  s.docs.put(tree.doc, uid);
}

function removeTree(s: Stores, uid: string) {
  s.docs.delete(uid);
  s.trees.delete(uid);
  s.media.delete(range(uid));
}

/** Make a stored tree the recovery copy; whatever was there before is dropped. */
function keepAsPrevious(s: Stores, uid: string, after: () => void) {
  then(s.docs.get(uid), (doc) => then(s.trees.get(uid), (info: TreeInfo | undefined) => {
    if (!doc) return after();
    s.media.delete(range(PREV));
    s.kv.put({ doc, dirty: !!info?.dirty, locked: info?.locked, originals: info?.originals, share: info?.share, at: Date.now() } satisfies PreviousTree, 'previous');
    moveMedia(s.media, uid, PREV, after);
  }));
}

/** Autosave. Stores photos or documents that came with the change in the same transaction. */
export async function saveTree(tree: StoredTree, media?: MediaBlobs): Promise<void> {
  await write((s) => {
    putTree(s, tree, media);
    s.kv.put(tree.doc.uid, 'active');
  });
}

/** Only the backup state changed (saved to a file, reminder snoozed). */
export async function saveState(uid: string, state: BackupState): Promise<void> {
  await write((s) => then(s.trees.get(uid), (info: TreeInfo | undefined) => {
    if (info) s.trees.put({ uid, title: info.title, people: info.people, openedAt: info.openedAt, ...state }, uid);
  }));
}

function read(s: Stores, uid: string, done: (tree: StoredTree) => void) {
  then(s.docs.get(uid), (doc) => then(s.trees.get(uid), (info: TreeInfo | undefined) => {
    if (doc) done({ doc, state: info ? stateOf(info) : { dirty: true } });
  }));
}

export async function loadActive(): Promise<StoredTree | undefined> {
  return run<StoredTree>('readonly', (s, done) => then(s.kv.get('active'), (uid) => {
    if (uid) read(s, uid, done);
  }));
}

/** Newest first. */
export async function listTrees(): Promise<TreeInfo[]> {
  const all = await run<TreeInfo[]>('readonly', (s, done) => then(s.trees.getAll(), done));
  return (all ?? []).sort((a, b) => b.openedAt - a.openedAt);
}

export async function readTree(uid: string): Promise<StoredTree | undefined> {
  return run<StoredTree>('readonly', (s, done) => read(s, uid, done));
}

/** Show another stored tree. `leaving`: an untouched starter tree that need not stay in the list. */
export async function openTree(uid: string, leaving?: string): Promise<StoredTree | undefined> {
  return write<StoredTree>((s, done) => read(s, uid, (tree) => {
    s.trees.put(infoOf(tree.doc, tree.state), uid);
    s.kv.put(uid, 'active');
    if (leaving && leaving !== uid) removeTree(s, leaving);
    done(tree);
  }));
}

/** Add a tree and show it. One with the same uid makes way and becomes the recovery copy. */
export async function addTree(tree: StoredTree, media: MediaBlobs, leaving?: string): Promise<void> {
  const uid = tree.doc.uid!;
  await write((s) => keepAsPrevious(s, uid, () => {
    if (leaving && leaving !== uid) removeTree(s, leaving);
    putTree(s, tree, media);
    s.kv.put(uid, 'active');
  }));
}

/** Delete a tree; it becomes the recovery copy. `next` is shown instead when the deleted tree was on screen. */
export async function deleteTree(uid: string, next?: StoredTree): Promise<void> {
  await write((s) => keepAsPrevious(s, uid, () => {
    removeTree(s, uid);
    if (next) {
      putTree(s, next);
      s.kv.put(next.doc.uid, 'active');
    }
  }));
}

export async function loadPrevious(): Promise<PreviousTree | undefined> {
  return run<PreviousTree>('readonly', (s, done) => then(s.kv.get('previous'), done));
}

/**
 * Bring the recovery copy back and show it. When the same tree is still in the list the two change places, so
 * restoring can itself be undone; a deleted tree simply returns to the list.
 */
export async function restorePrevious(leaving?: string): Promise<StoredTree | undefined> {
  return write<StoredTree>((s, done) => then(s.kv.get('previous'), (previous: PreviousTree | undefined) => {
    if (!previous) return;
    const uid = previous.doc.uid!;
    const back: StoredTree = { doc: previous.doc, state: { dirty: previous.dirty, locked: previous.locked, originals: previous.originals, share: previous.share } };
    const spare = `${PREV}2`;
    moveMedia(s.media, PREV, spare, () => {
      s.kv.delete('previous');
      keepAsPrevious(s, uid, () => moveMedia(s.media, spare, uid, () => {
        putTree(s, back);
        s.kv.put(uid, 'active');
        if (leaving && leaving !== uid) removeTree(s, leaving);
        done(back);
      }));
    });
  }));
}

export async function putMedia(uid: string, id: string, blob: Blob): Promise<void> {
  await write((s) => void s.media.put(blob, `${uid}/${id}`));
}

export async function getMedia(uid: string, id: string): Promise<Blob | undefined> {
  return run<Blob>('readonly', (s, done) => then(s.media.get(`${uid}/${id}`), done));
}

export async function allMedia(uid: string): Promise<MediaBlobs> {
  const all = await run<MediaBlobs>('readonly', (s, done) => then(s.media.getAllKeys(range(uid)), (keys) =>
    then(s.media.getAll(range(uid)), (blobs) => done(new Map(keys.map((k, i) => [String(k).slice(uid.length + 1), blobs[i] as Blob]))))));
  return all ?? new Map();
}
