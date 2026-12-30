/**
 * What someone changed in a shared copy, as a list that can be applied to another version of that copy
 * (docs/adr/0007). Two relatives who start from the same version and save at the same time each have a list;
 * applying both, in any order, keeps the work of both. The owner's review uses the same lists, so it shows what
 * the relatives changed and not what the owner changed in the meantime.
 *
 * People and families are named by uid here, never by `I1`/`F1`: two copies give the same number to different people.
 */
import { hashUid } from './ids';
import { MERGE_FIELDS } from './merge';
import { childrenOf, clone, idAllocator, isDescendant, parentsOf, partnersOf, removePersonUnchecked } from './relations';
import type { Family, Person, TreeDoc } from './types';

type Value = string | boolean;
export const PERSON_FIELDS = MERGE_FIELDS.filter((f) => f !== 'nik');
export const FAMILY_FIELDS = ['marriageDate', 'divorced', 'divorceDate'] as const;
type PersonField = (typeof PERSON_FIELDS)[number];
type FamilyField = (typeof FAMILY_FIELDS)[number];
type Role = 'partners' | 'children';

export type Change =
  | { kind: 'person'; uid: string; at: number }
  | { kind: 'field'; uid: string; field: PersonField; from: Value; to: Value; at: number }
  | { kind: 'photos'; uid: string; add: string[]; drop: string[]; at: number }
  /** Deleted, or merged into another person (`into`). */
  | { kind: 'gone'; uid: string; into?: string }
  | { kind: 'aliases'; uid: string; aliases: string[] }
  | { kind: 'family'; uid: string; at: number }
  /** No longer there, or merged into another family (`into`). */
  | { kind: 'dissolved'; uid: string; into?: string }
  | { kind: 'marriage'; uid: string; field: FamilyField; from: Value; to: Value; at: number }
  | { kind: 'link'; uid: string; role: Role; person: string; add: boolean; at: number };

/** What a change is about: the same for two people who fill in the same thing. */
export const keyOf = (c: Change): string => {
  if (c.kind === 'field' || c.kind === 'marriage') return `${c.uid} ${c.field}`;
  if (c.kind === 'link') return `${c.uid} ${c.role} ${c.person}`;
  return `${c.uid} ${c.kind}`;
};

const uidsOf = (r: { uid?: string; aliases?: string[] }) => [r.uid!, ...(r.aliases ?? [])];
const val = (r: object, field: string): Value => {
  const v = (r as Record<string, Value | undefined>)[field];
  return v ?? (field === 'deceased' || field === 'divorced' ? false : '');
};

/** Finds records by uid, also when they were merged into another one since. */
class Index {
  private own = new Map<string, string>();
  private alias = new Map<string, string>();
  constructor(records: (Person | Family)[]) {
    records.forEach((r) => this.add(r));
  }
  add(r: Person | Family) {
    this.own.set(r.uid!, r.id);
    for (const a of r.aliases ?? []) this.alias.set(a, r.id);
  }
  remove(uid: string) {
    this.own.delete(uid);
  }
  get = (uid: string) => this.own.get(uid) ?? this.alias.get(uid);
  exact = (uid: string) => this.own.get(uid);
}
const people = (d: TreeDoc) => d.order.map((id) => d.persons[id]);
const families = (d: TreeDoc) => d.familyOrder.map((id) => d.families[id]);
const relatives = (d: TreeDoc, id: string) => [...parentsOf(d, id), ...partnersOf(d, id), ...childrenOf(d, id)].map((x) => d.persons[x].uid!);

/** People of `a` that somebody filled in, or gave another relative, in `b`: a deletion elsewhere does not take them away. */
function workedOn(a: TreeDoc, b: TreeDoc): Set<string> {
  const inB = new Index(people(b));
  const famB = new Index(families(b));
  const married = new Set(families(a).flatMap((was) => {
    const f = b.families[famB.exact(was.uid!) ?? ''];
    return f && FAMILY_FIELDS.some((x) => val(f, x) !== val(was, x)) ? was.partners.map((p) => a.persons[p].uid!) : [];
  }));
  return new Set(people(a).filter((was) => {
    const id = inB.exact(was.uid!);
    if (!id) return false;
    if (married.has(was.uid!)) return true;
    if (PERSON_FIELDS.some((f) => val(b.persons[id], f) !== val(was, f))) return true;
    if ((b.gallery[id] ?? []).some((m) => !a.gallery[was.id]?.includes(m))) return true;
    const kin = relatives(a, was.id);
    return relatives(b, id).some((u) => !kin.includes(u));
  }).map((p) => p.uid!));
}

/** From `a` to `b`, two versions of one tree. */
export function changesBetween(a: TreeDoc, b: TreeDoc): Change[] {
  const out: Change[] = [];
  const inB = new Index(people(b));
  const inA = new Index(people(a));
  for (const p of people(b)) {
    const at = p.updatedAt ?? 0;
    const before = inA.exact(p.uid!);
    if (!before) {
      out.push({ kind: 'person', uid: p.uid!, at });
      continue;
    }
    const was = a.persons[before];
    for (const field of PERSON_FIELDS) {
      const from = val(was, field);
      const to = val(p, field);
      if (from !== to) out.push({ kind: 'field', uid: p.uid!, field, from, to, at });
    }
    const old = a.gallery[before] ?? [];
    const now = b.gallery[p.id] ?? [];
    const add = now.filter((m) => !old.includes(m));
    const drop = old.filter((m) => !now.includes(m));
    if (add.length || drop.length) out.push({ kind: 'photos', uid: p.uid!, add, drop, at });
    const aliases = (p.aliases ?? []).filter((u) => !was.aliases?.includes(u));
    if (aliases.length) out.push({ kind: 'aliases', uid: p.uid!, aliases });
  }

  const famB = new Index(families(b));
  const famA = new Index(families(a));
  const uids = (d: TreeDoc, ids: string[]) => ids.map((id) => d.persons[id].uid!);
  for (const f of families(b)) {
    const at = f.updatedAt ?? 0;
    const before = famA.exact(f.uid!);
    if (!before) {
      out.push({ kind: 'family', uid: f.uid!, at });
      continue;
    }
    const was = a.families[before];
    for (const field of FAMILY_FIELDS) {
      const from = val(was, field);
      const to = val(f, field);
      if (from !== to) out.push({ kind: 'marriage', uid: f.uid!, field, from, to, at });
    }
    for (const role of ['partners', 'children'] as const) {
      const old = uids(a, was[role]);
      const now = uids(b, f[role]);
      for (const person of now) if (!old.includes(person)) out.push({ kind: 'link', uid: f.uid!, role, person, add: true, at });
      // Somebody who left the tree altogether is reported once, as `gone`.
      for (const person of old) if (!now.includes(person) && inB.exact(person)) out.push({ kind: 'link', uid: f.uid!, role, person, add: false, at });
    }
  }
  for (const f of families(a)) {
    if (famB.exact(f.uid!)) continue;
    const into = famB.get(f.uid!);
    out.push({ kind: 'dissolved', uid: f.uid!, ...(into ? { into: b.families[into].uid! } : {}) });
  }
  for (const p of people(a)) {
    if (inB.exact(p.uid!)) continue;
    const into = inB.get(p.uid!);
    out.push({ kind: 'gone', uid: p.uid!, ...(into ? { into: b.persons[into].uid! } : {}) });
  }
  return out;
}

/** `doc` has something that is not in `base`, or a NIK that was not sent yet. */
export const hasWork = (base: TreeDoc, doc: TreeDoc, niks: Record<string, { nik: string }>): boolean =>
  changesBetween(base, doc).length > 0 || people(doc).some((p) => p.nik && niks[p.uid!]?.nik !== p.nik);

/** Two values for one thing. `won`: the change replaced what was there. */
export interface Clash {
  key: string;
  won: boolean;
  /** The value that is not in the tree now, and when it was filled in. */
  value: Value;
  at: number;
}

export interface Applied {
  doc: TreeDoc;
  /** Changes that made a difference. */
  done: Change[];
  clashes: Clash[];
}

/**
 * Applies the changes from `a` to `b` onto `target`, a third version. When both changed the same thing, the newest
 * wins (or always the change, with `force`) and the other value is reported. Nothing that somebody worked on is
 * dropped: a person who was deleted on one side and edited on the other stays.
 */
export function applyChanges(target: TreeDoc, a: TreeDoc, b: TreeDoc, opts: { changedAt?: (key: string) => number | undefined; force?: boolean } = {}): Applied {
  const changes = changesBetween(a, b);
  if (!changes.length) return { doc: target, done: [], clashes: [] };
  let doc = clone(target);
  doc.gallery = { ...target.gallery };
  doc.media = { ...target.media };
  const done: Change[] = [];
  const clashes: Clash[] = [];
  /** Numbers of the people who are gone. */
  const left: string[] = [];
  const newPersonId = idAllocator(doc, 'I');
  const newFamilyId = idAllocator(doc, 'F');
  const who = new Index(people(doc));
  const fams = new Index(families(doc));
  const fromB = new Index(people(b));
  const famFromB = new Index(families(b));
  const inA = new Index(people(a));
  const famInA = new Index(families(a));
  /** People and families brought over whole: what `b` changed in them came along. */
  const brought = new Set<string>();
  /** Their families in `b`. */
  const rejoin = new Set<string>();
  const bringMedia = (id: string) => {
    if (id && !doc.media[id] && b.media[id]) doc.media[id] = b.media[id];
    return doc.media[id] ? id : '';
  };

  /** Brings a person over from `b`: a new one, or one that was deleted here. */
  const bring = (uid: string): string | undefined => {
    const have = who.get(uid);
    if (have) return have;
    const source = fromB.get(uid);
    if (!source) return undefined;
    const { nik: _nik, aliases, ...p } = b.persons[source];
    const free = aliases?.filter((u) => !who.get(u));
    const id = newPersonId();
    doc.persons[id] = { ...p, ...(free?.length ? { aliases: free } : {}), id, photoId: bringMedia(p.photoId) };
    doc.order.push(id);
    const gallery = (b.gallery[source] ?? []).map(bringMedia).filter(Boolean);
    if (gallery.length) doc.gallery[id] = gallery;
    who.add(doc.persons[id]);
    brought.add(uid);
    for (const f of families(b)) if ([...f.partners, ...f.children].includes(source)) rejoin.add(f.uid!);
    return id;
  };
  const put = (f: Family) => {
    doc.families[f.id] = f;
  };
  const samePartners = (x: string[], y: string[]) => x.length === y.length && x.every((p) => y.includes(p));

  const link = (fid: string, role: Role, id: string): boolean => {
    const f = doc.families[fid];
    if ([...f.partners, ...f.children].includes(id)) return false;
    // Two changes that are fine by themselves can together make someone their own ancestor.
    if (role === 'children' ? f.partners.some((p) => isDescendant(doc, id, p)) : f.children.some((c) => isDescendant(doc, c, id))) return false;
    if (role === 'partners' && f.partners.length > 1) {
      // Both sides added another partner: the second one gets a family of their own.
      const uid = hashUid(`${f.uid} ${doc.persons[id].uid}`);
      if (fams.get(uid)) return false;
      const source = famFromB.get(f.uid!);
      const other = source ? b.families[source].partners.map((p) => who.get(b.persons[p].uid!)).find((p) => p && p !== id) : undefined;
      if (!other) return false;
      const next: Family = { id: newFamilyId(), uid, partners: [other, id], children: [] };
      doc.familyOrder.push(next.id);
      put(next);
      fams.add(next);
      return true;
    }
    put({ ...f, [role]: [...f[role], id] });
    return true;
  };
  /** The family here; brought over from `b`, or the one that already has the same partners. */
  const family = (uid: string): string | undefined => {
    const have = fams.get(uid);
    const source = famFromB.get(uid);
    if (!source) return have;
    const fb = b.families[source];
    const here = (ids: string[]) => ids.map((id) => who.get(b.persons[id].uid!)).filter((id): id is string => !!id);
    const partners = here(fb.partners);
    let fid = have ?? (partners.length ? doc.familyOrder.find((id) => samePartners(doc.families[id].partners, partners) && !famFromB.exact(doc.families[id].uid!) && !famInA.exact(doc.families[id].uid!)) : undefined);
    if (!fid) {
      if (partners.length + here(fb.children).length < 2) return undefined;
      fid = newFamilyId();
      put({ ...fb, id: fid, partners: [], children: [] });
      doc.familyOrder.push(fid);
      fams.add(doc.families[fid]);
      brought.add(uid);
    } else if (!have) {
      put({ ...doc.families[fid], aliases: [...new Set([...(doc.families[fid].aliases ?? []), ...uidsOf(fb)])] });
      fams.add(doc.families[fid]);
      for (const field of FAMILY_FIELDS) if (!val(doc.families[fid], field) && val(fb, field)) put({ ...doc.families[fid], [field]: fb[field] });
    }
    for (const p of partners) link(fid, 'partners', p);
    for (const c of here(fb.children)) link(fid, 'children', c);
    return fid;
  };

  /** Sets a value, or settles who wins when it was changed on both sides. */
  const settle = (change: Extract<Change, { kind: 'field' | 'marriage' }>, record: Person | Family, set: (v: Value) => void) => {
    // They may have been merged into another record here.
    const c = { ...change, uid: record.uid! };
    const now = val(record, c.field);
    if (now === c.to) {
      if (brought.has(change.uid)) done.push(c);
      return;
    }
    if (now !== c.from) {
      const at = opts.changedAt?.(keyOf(c)) ?? record.updatedAt ?? 0;
      const won = opts.force || c.at >= at;
      clashes.push({ key: keyOf(c), won, value: won ? now : c.to, at: won ? at : c.at });
      if (!won) return;
    }
    set(c.to);
    done.push(c);
  };

  const of = <K extends Change['kind']>(kind: K) => changes.filter((c): c is Extract<Change, { kind: K }> => c.kind === kind);
  const setField = (c: Extract<Change, { kind: 'field' }>, id: string) =>
    settle(c, doc.persons[id], (v) => {
      const p = doc.persons[id];
      doc.persons[id] = { ...p, [c.field]: c.field === 'photoId' ? bringMedia(v as string) : v, updatedAt: Math.max(p.updatedAt ?? 0, c.at) };
    });
  const addPhotos = (id: string, add: string[], drop: string[] = []) => {
    const old = doc.gallery[id] ?? [];
    const next = [...new Set([...old.filter((m) => !drop.includes(m)), ...add.map(bringMedia)])].filter((m) => m && m !== doc.persons[id].photoId);
    if (samePartners(old, next)) return false;
    if (next.length) doc.gallery[id] = next;
    else delete doc.gallery[id];
    return true;
  };

  const keepHere = workedOn(a, target);
  for (const uid of workedOn(a, b)) if (!who.get(uid)) bring(uid);
  for (const c of of('person')) if (!who.get(c.uid) && bring(c.uid)) done.push(c);
  for (const c of of('field')) {
    const id = who.get(c.uid);
    if (id) setField(c, id);
  }
  for (const c of of('photos')) {
    const id = who.get(c.uid);
    if (id && (addPhotos(id, c.add, c.drop) || brought.has(c.uid))) done.push(c);
  }
  // What was taken away goes first: a child who moves to other parents must not have both.
  for (const c of of('link')) {
    if (c.add) continue;
    const fid = fams.get(c.uid);
    const id = who.get(c.person);
    if (!fid || !id || !doc.families[fid][c.role].includes(id)) continue;
    put({ ...doc.families[fid], [c.role]: doc.families[fid][c.role].filter((x) => x !== id) });
    done.push(c);
  }
  for (const c of of('gone')) {
    const id = who.exact(c.uid);
    if (!id || doc.order.length < 2) continue;
    const into = c.into && who.get(c.into);
    if (into === id || (!into && keepHere.has(c.uid))) continue;
    if (into) {
      const before = doc.families;
      doc.families = { ...before };
      for (const f of families(doc)) {
        if (![...f.partners, ...f.children].includes(id)) continue;
        // Where `b` knows the family, it also knows whether the one they were merged into belongs there.
        const there = famFromB.get(f.uid!);
        const intoB = fromB.get(c.into!);
        if (there && ![...b.families[there].partners, ...b.families[there].children].includes(intoB!)) continue;
        const swap = (ids: string[]) => [...new Set(ids.map((x) => (x === id ? into : x)))];
        const partners = swap(f.partners);
        put({ ...f, partners, children: swap(f.children).filter((x) => !partners.includes(x)) });
      }
      if (childrenOf(doc, into).some((x) => isDescendant(doc, x, into))) {
        doc.families = before;
        continue;
      }
      const p = doc.persons[id];
      doc.persons[into] = { ...doc.persons[into], aliases: [...new Set([...(doc.persons[into].aliases ?? []), ...uidsOf(p)])] };
      who.add(doc.persons[into]);
      // What was filled in here, on the record that is now gone.
      const was = a.persons[inA.exact(c.uid)!];
      for (const field of PERSON_FIELDS) {
        const [from, to] = [val(was, field), val(p, field)];
        if (from !== to) setField({ kind: 'field', uid: c.uid, field, from, to, at: p.updatedAt ?? 0 }, into);
      }
      addPhotos(into, (doc.gallery[id] ?? []).filter((m) => !a.gallery[was.id]?.includes(m)));
    }
    who.remove(c.uid);
    left.push(id);
    for (const f of families(doc)) put({ ...f, partners: f.partners.filter((x) => x !== id), children: f.children.filter((x) => x !== id) });
    doc.order = doc.order.filter((x) => x !== id);
    if (doc.focusId === id) doc.focusId = into || doc.order[0];
    done.push(c);
  }

  for (const c of of('aliases')) {
    const id = who.get(c.uid);
    // One that is known here belongs to somebody already.
    const aliases = c.aliases.filter((u) => !who.get(u));
    if (!id || !aliases.length) continue;
    doc.persons[id] = { ...doc.persons[id], aliases: [...(doc.persons[id].aliases ?? []), ...aliases] };
    who.add(doc.persons[id]);
    done.push(c);
  }

  for (const c of of('family')) {
    if (!fams.get(c.uid) && family(c.uid)) done.push(c);
  }
  for (const uid of rejoin) {
    const fid = fams.get(uid);
    const f = b.families[famFromB.exact(uid)!];
    if (!fid) family(uid);
    else for (const role of ['partners', 'children'] as const) for (const x of f[role]) {
      const other = b.persons[x].uid!;
      if (brought.has(other) && who.get(other)) link(fid, role, who.get(other)!);
    }
  }
  for (const c of of('marriage')) {
    const fid = fams.get(c.uid);
    if (fid) settle(c, doc.families[fid], (v) => put({ ...doc.families[fid], [c.field]: v, updatedAt: Math.max(doc.families[fid].updatedAt ?? 0, c.at) }));
  }
  for (const c of of('link')) {
    if (!c.add) continue;
    const id = who.get(c.person);
    const known = id && fams.get(c.uid);
    if (known ? link(known, c.role, id) : id && family(c.uid)) done.push(c);
  }
  for (const c of of('dissolved')) {
    const fid = fams.exact(c.uid);
    if (!fid) continue;
    const f = doc.families[fid];
    const into = c.into && fams.get(c.into);
    const old = a.families[famInA.exact(c.uid)!];
    const news = (['partners', 'children'] as const).flatMap((role) =>
      f[role].filter((x) => !old[role].some((o) => who.get(a.persons[o].uid!) === x)).map((x) => [role, x] as const));
    if (into && into !== fid) {
      for (const [role, x] of news) link(into, role, x);
      put({ ...doc.families[into], aliases: [...new Set([...(doc.families[into].aliases ?? []), ...uidsOf(f)])] });
    } else if (news.length || [...f.partners, ...f.children].some((x) => !fromB.get(doc.persons[x].uid!))) continue;
    put({ ...f, partners: [], children: [] });
    done.push(c);
  }

  // A family of one says nothing.
  for (const f of families(doc)) if (f.partners.length + f.children.length < 2) delete doc.families[f.id];
  doc.familyOrder = doc.familyOrder.filter((id) => doc.families[id]);
  for (const id of left) {
    delete doc.gallery[id];
    doc = removePersonUnchecked(doc, id);
  }
  // A family that could not be put back made no difference.
  const real = done.filter((c) => (c.kind !== 'family' && c.kind !== 'marriage') || !!doc.families[fams.get(c.uid) ?? '']);
  return { doc: real.length || brought.size ? doc : target, done: real, clashes };
}
