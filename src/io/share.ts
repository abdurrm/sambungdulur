/**
 * "Lengkapi bersama": one shared copy of a tree that relatives fill in, and the owner reviews (docs/adr/0007).
 *
 * The shared file is a .sambung ZIP with two more files:
 *   base.json   the tree as the owner last published it; what differs from it are the relatives' proposals
 *   share.json  who filled in what, answers that lost to a newer one, and NIK that only the owner can read
 *
 * Google Drive keeps the last upload and cannot refuse one, but it keeps every upload as a revision. So each
 * upload names the revisions it contains. One that is in Drive and named nowhere was overtaken by somebody else's
 * upload; whoever comes next adds its changes. Doing that twice is harmless.
 */
import { upgradeTree } from '../gedcom/gedcom';
import { applyChanges, changesBetween, keyOf } from '../model/changes';
import { exportBranch } from '../model/exportBranch';
import { shareCopy } from '../model/shareCopy';
import { DEFAULT_SETTINGS, type MediaItem, type TreeDoc } from '../model/types';
import { t } from '../i18n';
import { buildSambung, parseSambung, readExtra } from './sambungFile';

export type Bytes = Map<string, Uint8Array>;
/** Name of the Google account that filled something in, and when. Never an email address. */
export interface Credit {
  n: string;
  at: number;
}
/** An answer that was replaced by a newer one: kept for the owner. */
export interface OtherAnswer extends Credit {
  id: string;
  key: string;
  value: string | boolean;
}
export interface SealedNik extends Credit {
  id: string;
  uid: string;
  box: string;
}
export interface ShareInfo {
  v: 1;
  owner: string;
  /** The owner's public key, for NIK. */
  key: string;
  /** Counts the owner's publications; the newest `base` counts. */
  published: number;
  /** This revision was written by the owner. */
  byOwner?: true;
  /** The revision this one was made from, and all others it contains. */
  parent?: string;
  merged: string[];
  /** Change key (model/changes.ts) -> who. */
  by: Record<string, Credit>;
  others: OtherAnswer[];
  niks: SealedNik[];
  /** Ids of answers and NIK the owner has dealt with. */
  settled: string[];
}
export interface SharedTree {
  doc: TreeDoc;
  base: TreeDoc;
  media: Bytes;
  info: ShareInfo;
}

const NEWEST = 500;
/** Longest name, so that a made-up file cannot fill the screen. */
const NAME = 80;

// ---- The file ---------------------------------------------------------------------------

export function packShared({ doc, base, media, info }: SharedTree): Uint8Array {
  // Photos nobody uses any more stay behind, except those the owner can still choose.
  const used = new Set([...doc.order.map((id) => doc.persons[id].photoId), ...Object.values(doc.gallery).flat(), ...info.others.filter((o) => o.key.endsWith(' photoId')).map((o) => o.value)]);
  const slim = { ...doc, media: Object.fromEntries(Object.entries(doc.media).filter(([id]) => used.has(id))) };
  return buildSambung(slim, media, { extra: { 'base.json': base, 'share.json': info } });
}

/** Everything people can write to can hold anything: only a tree that hangs together gets through. */
function checked(doc: TreeDoc): TreeDoc {
  const tree = upgradeTree({ ...doc, gedcomSource: undefined, kkSources: {} });
  const ok = tree.order.length > 0 && tree.order.length === Object.keys(tree.persons).length && tree.order.every((id) => tree.persons[id]?.id === id) &&
    tree.familyOrder.length === Object.keys(tree.families).length &&
    tree.familyOrder.every((id) => tree.families[id]?.id === id && [...tree.families[id].partners, ...tree.families[id].children].every((p) => tree.persons[p]));
  if (!ok) throw new Error(t('shErrFile'));
  return tree;
}
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
const list = <T,>(v: unknown): T[] => (Array.isArray(v) ? v : []);

export function unpackShared(bytes: Uint8Array): SharedTree {
  const { doc, media } = parseSambung(bytes);
  const raw = readExtra(bytes, 'share.json') as Partial<ShareInfo> | undefined;
  const base = readExtra(bytes, 'base.json') as TreeDoc | undefined;
  if (!raw || !base) throw new Error(t('shErrFile'));
  if (raw.v !== 1) throw new Error(t('shErrNewer'));
  const credit = (c: Partial<Credit>): Credit => ({ n: text(c?.n, NAME), at: Number(c?.at) || 0 });
  return {
    doc: checked(doc), base: checked(base), media,
    info: {
      v: 1, owner: text(raw.owner, NAME), key: text(raw.key, 4000), published: Number(raw.published) || 0,
      ...(raw.byOwner ? { byOwner: true } : {}), ...(raw.parent ? { parent: text(raw.parent, 200) } : {}),
      merged: list<string>(raw.merged).map(String),
      by: Object.fromEntries(Object.entries(raw.by ?? {}).map(([k, c]) => [k, credit(c)])),
      others: list<OtherAnswer>(raw.others).map((o) => ({ ...credit(o), id: text(o.id, 64), key: text(o.key, 300), value: typeof o.value === 'boolean' ? o.value : String(o.value ?? '') })),
      niks: list<SealedNik>(raw.niks).map((x) => ({ ...credit(x), id: text(x.id, 64), uid: text(x.uid, 64), box: text(x.box, 4000) })),
      settled: list<string>(raw.settled).map(String),
    },
  };
}

// ---- Copies -----------------------------------------------------------------------------

/**
 * Photos get a name made from their content: two relatives' photos never share an id, and the same photo is
 * never there twice. `ids`: old id -> new id, for every photo whose bytes are here.
 */
export async function photoIds(doc: TreeDoc, media: Bytes): Promise<Map<string, string>> {
  const used = new Set([...doc.order.map((id) => doc.persons[id].photoId), ...Object.values(doc.gallery).flat()]);
  const ids = new Map<string, string>();
  for (const id of used) {
    const bytes = media.get(id);
    if (!bytes || !doc.media[id] || doc.media[id].document) continue;
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource));
    ids.set(id, `M${[...hash.slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('')}`);
  }
  return ids;
}

/** The same tree with those ids; other media keep theirs. */
export function renamePhotos(doc: TreeDoc, ids: Map<string, string>): TreeDoc {
  if ([...ids].every(([from, to]) => from === to)) return doc;
  const name = (id: string) => ids.get(id) ?? id;
  const media: TreeDoc['media'] = {};
  for (const item of Object.values(doc.media)) {
    const id = name(item.id);
    const plain = { id, fileName: `${id}.${item.mime === 'image/png' ? 'png' : 'jpg'}`, mime: item.mime, sourcePath: '', available: true } satisfies MediaItem;
    media[id] = id === item.id ? item : plain;
    if (id !== item.id && item.background) media[item.id] = item;
  }
  return {
    ...doc, media,
    persons: Object.fromEntries(Object.entries(doc.persons).map(([id, p]) => [id, p.photoId && ids.has(p.photoId) ? { ...p, photoId: name(p.photoId) } : p])),
    gallery: Object.fromEntries(Object.entries(doc.gallery).map(([id, list]) => [id, [...new Set(list.map(name))]])),
  };
}

export interface Scope {
  /** Uid of the person whose branch is shared; the whole tree without one. */
  root?: string;
}

/** What relatives get to see: no NIK, no KK, no GEDCOM source, no looks. `keep`: uids that are in the shared copy already. */
export async function ownerCopy(src: TreeDoc, media: Bytes, share: { id: string; scope: Scope; keep?: string[] }): Promise<{ doc: TreeDoc; media: Bytes }> {
  const byUid = new Map(src.order.flatMap((id) => [src.persons[id].uid!, ...(src.persons[id].aliases ?? [])].map((u) => [u, id] as const)));
  const root = share.scope.root && byUid.get(share.scope.root);
  if (share.scope.root && !root) throw new Error(t('shErrRoot'));
  const part = root ? exportBranch(src, root, { partners: true, keep: (share.keep ?? []).flatMap((u) => byUid.get(u) ?? []) }) : shareCopy(src);
  const ids = await photoIds(part, media);
  const doc = renamePhotos(part, ids);
  const have = new Set(ids.values());
  return {
    doc: {
      uid: share.id, title: src.title, order: doc.order, families: doc.families, familyOrder: doc.familyOrder, origin: 'sambung',
      persons: Object.fromEntries(Object.entries(doc.persons).map(([id, p]) => [id, { ...p, photoId: have.has(p.photoId) ? p.photoId : '' }])),
      gallery: Object.fromEntries(Object.entries(doc.gallery).map(([id, l]) => [id, l.filter((m) => have.has(m))] as const).filter(([, l]) => l.length)),
      media: Object.fromEntries(Object.entries(doc.media).filter(([id]) => have.has(id))),
      focusId: root ?? doc.focusId, manual: { personDx: {}, familyDy: {} }, collapsed: {}, compactCards: {}, kkSources: {},
      settings: { ...DEFAULT_SETTINGS, dateFormat: src.settings.dateFormat, surname: src.settings.surname, ...(root ? { ancestorGenerations: 0, descendantGenerations: -1 } : {}) },
    },
    media: new Map([...ids].map(([from, to]) => [to, media.get(from)!])),
  };
}

// ---- Combining --------------------------------------------------------------------------

const unique = <T extends { id: string }>(items: T[], settled: Set<string>) => [...new Map(items.filter((x) => !settled.has(x.id)).map((x) => [x.id, x])).values()].slice(-NEWEST);

/** Adds what changed from `from` to `other` to the shared tree. `who`: the person doing it now; otherwise `other` says so itself. */
export function combine(current: SharedTree, from: TreeDoc, other: { doc: TreeDoc; media: Bytes; info?: ShareInfo; base?: TreeDoc }, who?: string, force = false): SharedTree {
  const { byOwner: _byOwner, ...info } = current.info;
  const applied = applyChanges(current.doc, from, other.doc, { changedAt: (key) => info.by[key]?.at, force });
  const owner = force || !!other.info?.byOwner;
  const by = { ...info.by };
  const lost: OtherAnswer[] = [];
  // An answer without a name is the owner's own, and the owner still has it.
  const lose = (key: string, value: string | boolean, credit?: Credit) => {
    if (credit && value !== '') lost.push({ id: `${key} ${credit.at} ${credit.n}`.slice(0, 200), key, value, n: credit.n, at: credit.at });
  };
  for (const c of applied.clashes) lose(c.key, c.value, c.won ? info.by[c.key] : owner ? undefined : who !== undefined ? { n: who, at: c.at } : other.info?.by[c.key]);
  for (const c of applied.done) {
    const key = keyOf(c);
    const credit = who !== undefined && !owner ? { n: who, at: 'at' in c && c.at ? c.at : Date.now() } : other.info?.by[key];
    // Somebody replaced what another relative had filled in, on purpose: the owner still gets to see both.
    if ((c.kind === 'field' || c.kind === 'marriage') && !owner && credit && info.by[key]?.n !== credit.n && !lost.some((o) => o.key === key)) lose(key, c.from, info.by[key]);
    if (credit) by[key] = credit;
    else delete by[key];
  }
  const doc = { ...applied.doc, media: { ...applied.doc.media } };
  for (const o of lost) if (o.key.endsWith(' photoId') && !doc.media[o.value as string]) {
    const item = other.doc.media[o.value as string];
    if (item) doc.media[item.id] = item;
  }
  const settled = [...new Set([...info.settled, ...(other.info?.settled ?? [])])].slice(-NEWEST);
  const dealtWith = new Set(settled);
  const newer = !!other.info && other.info.published > info.published;
  return {
    doc: applied.done.length || applied.doc !== current.doc || lost.length ? doc : current.doc, base: newer ? other.base! : current.base, media: new Map([...current.media, ...other.media]),
    info: {
      ...info, published: Math.max(info.published, other.info?.published ?? 0), by, settled,
      others: unique([...info.others, ...(other.info?.others ?? []), ...lost], dealtWith),
      niks: unique([...info.niks, ...(other.info?.niks ?? [])], dealtWith),
    },
  };
}

// ---- Google Drive -----------------------------------------------------------------------

/** The part of Google Drive this needs (io/drive.ts), so that tests can play several people at once. */
export interface Remote {
  /** Ids of all revisions, oldest first; the last one is the current content. */
  revisions(): Promise<string[]>;
  read(revision: string): Promise<Uint8Array>;
  /** Returns the new revision. */
  write(bytes: Uint8Array): Promise<string>;
}

/** What is in Drive now, together with uploads that were overtaken. Only reads. `loose`: there were such uploads. */
export async function look(remote: Remote): Promise<{ shared: SharedTree; at: string; seen: string[]; loose: boolean }> {
  const revisions = await remote.revisions();
  const read = async (id: string) => unpackShared(await remote.read(id));
  let shared: SharedTree | undefined;
  let at = '';
  let problem: unknown;
  // Somebody may have put something else in its place; the last good version still counts.
  for (const id of [...revisions].reverse()) {
    try {
      shared = await read(id);
      at = id;
      break;
    } catch (e) {
      if (!isContent(e)) throw e;
      problem ??= e;
    }
  }
  if (!shared) throw problem ?? new Error(t('shErrFile'));
  const known = new Set([...shared.info.merged, at]);
  const missing = revisions.filter((id) => !known.has(id));
  for (const id of missing) {
    try {
      const other = await read(id);
      const from = other.info.parent && revisions.includes(other.info.parent) ? (await read(other.info.parent)).doc : other.base;
      shared = combine(shared, from, other, undefined, other.info.byOwner);
    } catch (e) {
      if (!isContent(e)) throw e;
    }
  }
  return { shared, at, seen: revisions, loose: missing.length > 0 };
}
/** A file that cannot be read is skipped; a connection that fails is not. */
const isContent = (e: unknown) => !(e instanceof Error && 'fault' in e);

const ROUNDS = 6;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface Synced {
  shared: SharedTree;
  revision: string;
  /** Something was written. */
  wrote: boolean;
}

/** Adds this person's work to the shared file until Drive has nothing that is not in it. Safe to repeat. */
export async function sync(remote: Remote, add: (shared: SharedTree) => Promise<SharedTree>): Promise<Synced> {
  let wrote = false;
  for (let round = 1; ; round++) {
    const { shared, at, seen, loose } = await look(remote);
    // Added again each round: when somebody overtook us, the new content does not have it yet.
    const next = await add(shared);
    if (next === shared && !loose) return { shared, revision: at, wrote };
    const revision = await remote.write(packShared({ ...next, info: { ...next.info, parent: at, merged: [...new Set([...next.info.merged, ...seen])].slice(-NEWEST) } }));
    wrote = true;
    const after = await remote.revisions();
    const overtaken = after.some((id) => id !== revision && !seen.includes(id) && !next.info.merged.includes(id));
    // Whatever is left after this many rounds is added by the next person who opens the copy.
    if (!overtaken || round === ROUNDS) return { shared: next, revision, wrote };
    await pause(Math.random() * 400 * round);
  }
}

// ---- Relatives --------------------------------------------------------------------------

/** `niks`: sealed already. Returns the same object when there is nothing to add. */
export function contribute(shared: SharedTree, base: TreeDoc, mine: { doc: TreeDoc; media: Bytes }, who: string, niks: SealedNik[]): SharedTree {
  const next = combine(shared, base, mine, who);
  const fresh = niks.filter((x) => !shared.info.settled.includes(x.id) && !shared.info.niks.some((y) => y.id === x.id));
  const same = next.doc === shared.doc && next.info.others.length === shared.info.others.length && !fresh.length;
  if (same) return shared;
  // Another number for the same person by the same relative replaces the earlier one.
  const left = shared.info.niks.filter((y) => !fresh.some((x) => x.uid === y.uid && x.n === y.n));
  return { ...next, info: { ...next.info, niks: [...left, ...fresh] } };
}

/** The relative's own tree after sending: with everybody's work, and still with their NIK, KK and looks. */
export function receive(local: TreeDoc, base: TreeDoc, shared: SharedTree, ids: Map<string, string>): TreeDoc {
  const { doc } = applyChanges(renamePhotos(local, ids), base, shared.doc, { force: true });
  return shared.doc.title === base.title ? doc : { ...doc, title: shared.doc.title };
}

// ---- The owner --------------------------------------------------------------------------

export function firstShared(copy: { doc: TreeDoc; media: Bytes }, owner: string, key: string): SharedTree {
  return { ...copy, base: copy.doc, info: { v: 1, owner, key, published: 1, byOwner: true, merged: [], by: {}, others: [], niks: [], settled: [] } };
}

/**
 * Brings the shared copy up to date with the owner's tree. `reviewed`: the shared copy as the owner reviewed it;
 * what was turned down then is taken back, and what came in since stays for the next review.
 */
export function publish(shared: SharedTree, copy: { doc: TreeDoc; media: Bytes }, reviewed?: { doc: TreeDoc; settled: string[] }): SharedTree {
  const from = reviewed?.doc ?? shared.base;
  if (!reviewed && !changesBetween(from, copy.doc).length && copy.doc.title === shared.base.title) return shared;
  const next = combine(shared, from, copy, undefined, true);
  const settled = [...new Set([...next.info.settled, ...(reviewed?.settled ?? [])])].slice(-NEWEST);
  const gone = new Set(settled);
  return {
    ...next, base: copy.doc, doc: next.doc.title === copy.doc.title ? next.doc : { ...next.doc, title: copy.doc.title },
    info: { ...next.info, settled, published: shared.info.published + 1, byOwner: true, others: next.info.others.filter((o) => !gone.has(o.id)), niks: next.info.niks.filter((x) => !gone.has(x.id)) },
  };
}

export interface Review {
  /** The owner's copy with everything the relatives changed. */
  doc: TreeDoc;
  media: Bytes;
  /** Who filled in what, by change key; NIK under "<uid> nik". */
  by: Record<string, Credit>;
  /** More answers to the same thing. */
  others: OtherAnswer[];
  /** Taken away by a relative. Only mentioned: the owner's own tree never loses anything by itself. */
  removed: { kind: 'person' | 'merged' | 'field' | 'link'; uid: string; what?: string; person?: string; into?: string; credit?: Credit }[];
  /** To hand to `publish` afterwards. */
  reviewed: { doc: TreeDoc; settled: string[] };
  /** NIK that could not be read. */
  unreadable: number;
}

/** What relatives propose, on top of the owner's own current copy: the owner's later changes do not show up as differences. */
export async function review(shared: SharedTree, copy: { doc: TreeDoc; media: Bytes }, open: (nik: SealedNik) => Promise<string | null>): Promise<Review> {
  const { info } = shared;
  const by = { ...info.by };
  const doc = { ...applyChanges(copy.doc, shared.base, shared.doc, { force: true }).doc };
  doc.media = { ...shared.doc.media, ...doc.media };
  const mine = new Map(copy.doc.order.map((id) => [copy.doc.persons[id].uid!, copy.doc.persons[id]]));
  doc.persons = Object.fromEntries(Object.entries(doc.persons).map(([id, p]) => [id, p.aliases ? { ...p, aliases: p.aliases.filter((u) => !mine.has(u)) } : p]));
  const at = new Map(doc.order.flatMap((id) => [doc.persons[id].uid!, ...(doc.persons[id].aliases ?? [])].map((u) => [u, id] as const)));
  const families = new Map(doc.familyOrder.flatMap((id) => [doc.families[id].uid!, ...(doc.families[id].aliases ?? [])].map((u) => [u, id] as const)));
  const ownFamilies = new Map(copy.doc.familyOrder.map((id) => [copy.doc.families[id].uid!, copy.doc.families[id]]));

  const others: OtherAnswer[] = [];
  let unreadable = 0;
  const niks: OtherAnswer[] = [];
  for (const x of info.niks) {
    const value = await open(x);
    if (value) niks.push({ id: x.id, key: `${x.uid} nik`, value, n: x.n, at: x.at });
    else unreadable++;
  }
  for (const o of [...info.others, ...niks.sort((x, y) => y.at - x.at)]) {
    const [uid, field] = o.key.split(' ');
    const person = at.get(uid);
    const family = families.get(uid);
    const record = person ? doc.persons[person] : family ? doc.families[family] : undefined;
    if (!record || o.value === '' || o.value === false) continue;
    const now = (record as unknown as Record<string, unknown>)[field] ?? '';
    const own = ((person ? mine.get(record.uid!) : ownFamilies.get(record.uid!)) as unknown as Record<string, unknown> | undefined)?.[field] ?? '';
    if (o.value === now || o.value === own) continue;
    if (now === own || now === '') {
      // Nothing else is proposed here (any more), so this answer is.
      const next = { ...record, [field]: o.value };
      if (person) doc.persons = { ...doc.persons, [person]: next as TreeDoc['persons'][string] };
      else doc.families = { ...doc.families, [family!]: next as TreeDoc['families'][string] };
      by[o.key] = { n: o.n, at: o.at };
    } else if (!others.some((x) => x.key === o.key && x.value === o.value)) others.push(o);
  }

  const removed: Review['removed'] = [];
  for (const c of changesBetween(shared.base, shared.doc)) {
    const credit = info.by[keyOf(c)];
    if (c.kind === 'gone' && mine.has(c.uid)) removed.push({ kind: c.into ? 'merged' : 'person', uid: c.uid, into: c.into, credit });
    else if ((c.kind === 'field' || c.kind === 'marriage') && c.from && !c.to && c.field !== 'photoId') removed.push({ kind: 'field', uid: c.uid, what: c.field, credit });
    else if (c.kind === 'link' && !c.add && mine.has(c.person)) removed.push({ kind: 'link', uid: c.uid, what: c.role, person: c.person, credit });
    else if (c.kind === 'dissolved' && !c.into) {
      const f = Object.values(shared.base.families).find((x) => x.uid === c.uid)!;
      const left = [...f.partners, ...f.children].map((id) => shared.base.persons[id].uid!).filter((u) => mine.has(u) && Object.values(shared.doc.persons).some((p) => p.uid === u));
      // Two people who are both still there, but no longer belong together.
      if (left.length > 1) removed.push({ kind: 'link', uid: c.uid, person: left.at(-1), credit });
    }
  }
  return { doc, media: new Map([...copy.media, ...shared.media]), by, others, removed, unreadable, reviewed: { doc: shared.doc, settled: [...info.others, ...info.niks].map((x) => x.id) } };
}

/** What relatives changed that the owner has not reviewed. */
export function waiting(shared: SharedTree): { count: number; names: string[] } {
  const { info } = shared;
  // A new person comes with a family link: that is one thing to look at.
  const changes = changesBetween(shared.base, shared.doc).filter((c) => c.kind !== 'link' || !c.add).filter((c) => c.kind !== 'family' && c.kind !== 'aliases');
  const count = changes.length + info.others.length + info.niks.length;
  const names = [...changes.flatMap((c) => info.by[keyOf(c)]?.n ?? []), ...info.others.map((o) => o.n), ...info.niks.map((x) => x.n)];
  return { count, names: [...new Set(names)] };
}
