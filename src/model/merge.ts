/**
 * Merging two copies of a tree, or two records of one person. Both go through `mergeTrees`: it builds the merged
 * tree from the choices made so far and lists everything there is to choose, so the review and the result can
 * never disagree. Nothing here is applied by itself (docs/adr/0005).
 */
import { mergeGedcomSource } from '../gedcom/mergeSource';
import { normalizeName } from '../kk/parse';
import { yearOf } from './dates';
import { clone, idAllocator, isDescendant, MAX_PARTNER_FAMILIES, parentFamilies, partnerFamilies, partnersOf, removePersonUnchecked } from './relations';
import type { Family, KkSource, MediaItem, Person, PersonFields, TreeDoc } from './types';

// ---------------------------------------------------------------------------
// Who is who
// ---------------------------------------------------------------------------

export type Reason = 'nik' | 'name' | 'birth' | 'parents' | 'family';
export interface Candidate { id: string; reasons: Reason[] }

function names(p: PersonFields): Set<string> {
  const given = normalizeName(p.givenName);
  if (!given) return new Set();
  const full = [p.surnameNow, p.surnameAtBirth].filter(Boolean).map((s) => given + normalizeName(s));
  return new Set(full.length ? full : [given]);
}
const common = (a: Set<string>, b: Set<string>) => [...a].some((x) => b.has(x));
const hasSurname = (p: PersonFields) => !!(p.surnameNow || p.surnameAtBirth);
function sameName(a: PersonFields, b: PersonFields): boolean {
  if (common(names(a), names(b))) return true;
  const given = normalizeName(a.givenName);
  return !!given && given === normalizeName(b.givenName) && (!hasSurname(a) || !hasSurname(b));
}

interface Kin { parents: string[]; partners: string[]; children: string[] }
const kinCache = new WeakMap<TreeDoc, Map<string, Kin>>();
/** Everybody's relatives in one pass; asking the families again for every pair is slow on big trees. */
function kinOf(doc: TreeDoc): Map<string, Kin> {
  let kin = kinCache.get(doc);
  if (!kin) {
    kin = new Map(doc.order.map((id) => [id, { parents: [], partners: [], children: [] }]));
    for (const fid of doc.familyOrder) {
      const f = doc.families[fid];
      for (const p of f.partners) kin.get(p)?.partners.push(...f.partners.filter((q) => q !== p));
      for (const p of f.partners) kin.get(p)?.children.push(...f.children);
      for (const c of f.children) kin.get(c)?.parents.push(...f.partners);
    }
    kinCache.set(doc, kin);
  }
  return kin;
}

/** Why `y` could be `x`. Null when nothing but the name agrees, or when they contradict each other. */
function evidence(a: TreeDoc, x: Person, b: TreeDoc, y: Person): Reason[] | null {
  const reasons: Reason[] = [];
  if (x.nik && y.nik) {
    if (x.nik !== y.nik) return null;
    reasons.push('nik');
  }
  const named = sameName(x, y);
  if (named) reasons.push('name');
  const certain = reasons[0] === 'nik';
  if (!certain && !named) return null;
  if (!certain && x.gender !== y.gender && x.gender !== 'other' && y.gender !== 'other') return null;
  const years = [yearOf(x.birthDate), yearOf(y.birthDate)];
  if (years[0] && years[1]) {
    if (x.birthDate === y.birthDate || (years[0] === years[1] && (/^\d+$/.test(x.birthDate) || /^\d+$/.test(y.birthDate)))) reasons.push('birth');
    else if (!certain && years[0] !== years[1]) return null;
  }
  const kinX = kinOf(a).get(x.id)!;
  const kinY = kinOf(b).get(y.id)!;
  const meet = (of: keyof Kin) =>
    kinX[of].some((p) => kinY[of].some((q) => (a === b ? p === q : false) || sameName(a.persons[p], b.persons[q])));
  if (meet('parents')) reasons.push('parents');
  if (meet('partners') || meet('children')) reasons.push('family');
  return certain || reasons.length > 1 ? reasons : null;
}

const strength = (c: Candidate) => (c.reasons.includes('nik') ? 10 : 0) + c.reasons.length;

/** Looks people up by NIK and given name, so big trees are not compared pair by pair. */
function lookup(doc: TreeDoc) {
  const index = new Map<string, string[]>();
  const keys = (p: Person) => {
    // "Budi" + "Santoso" and "Budi Santoso" without a surname must land in the same bucket.
    const given = normalizeName(p.givenName);
    return [...new Set([p.nik && `nik ${p.nik}`, given && `n ${given}`, ...[...names(p)].map((n) => `n ${n}`)].filter((k): k is string => !!k))];
  };
  for (const id of doc.order) for (const k of keys(doc.persons[id])) index.set(k, [...(index.get(k) ?? []), id]);
  return (p: Person) => [...new Set(keys(p).flatMap((k) => index.get(k) ?? []))];
}

const uidsOf = (r: { uid?: string; aliases?: string[] }) => [r.uid, ...(r.aliases ?? [])].filter((u): u is string => !!u);

export interface Matches {
  /** Same uid: certain. */
  same: Record<string, string>;
  /** People of the other tree who may already be here, best candidate first. */
  suggested: { id: string; candidates: Candidate[] }[];
  /** People of the other tree nobody here looks like. */
  others: string[];
}

/** People carrying the same uid (or one merged into it): person in `b` -> person in `a`. */
function sameByUid(a: TreeDoc, b: TreeDoc): Record<string, string> {
  const byUid = new Map(a.order.flatMap((id) => uidsOf(a.persons[id]).map((u) => [u, id] as const)));
  const same: Record<string, string> = {};
  for (const id of b.order) {
    const hit = uidsOf(b.persons[id]).map((u) => byUid.get(u)).find(Boolean);
    if (hit) same[id] = hit;
  }
  return same;
}

export function matchPeople(a: TreeDoc, b: TreeDoc): Matches {
  const same = sameByUid(a, b);
  const taken = new Set(Object.values(same));
  const find = lookup(a);
  const distinct = new Set([...(a.distinct ?? []), ...(b.distinct ?? [])]);
  const suggested: Matches['suggested'] = [];
  const others: string[] = [];
  for (const id of b.order) {
    if (same[id]) continue;
    const y = b.persons[id];
    const candidates = find(y)
      .filter((x) => !taken.has(x) && !distinct.has(pairKey(a.persons[x], y)))
      .map((x) => ({ id: x, reasons: evidence(a, a.persons[x], b, y) }))
      .filter((c): c is Candidate => !!c.reasons)
      .sort((p, q) => strength(q) - strength(p));
    if (candidates.length) suggested.push({ id, candidates });
    else others.push(id);
  }
  return { same, suggested, others };
}

export const pairKey = (x: Person, y: Person): string => [x.uid ?? x.id, y.uid ?? y.id].sort().join('|');

export interface Duplicate { a: string; b: string; reasons: Reason[] }

/** Possible duplicates inside one tree, strongest first. */
export function findDuplicates(doc: TreeDoc): Duplicate[] {
  const find = lookup(doc);
  const distinct = new Set(doc.distinct ?? []);
  const at = new Map(doc.order.map((id, i) => [id, i]));
  const out: Duplicate[] = [];
  for (const id of doc.order) {
    const y = doc.persons[id];
    for (const other of find(y)) {
      if (at.get(other)! >= at.get(id)! || distinct.has(pairKey(doc.persons[other], y))) continue;
      const reasons = evidence(doc, doc.persons[other], doc, y);
      if (reasons && !duplicateBlocker(doc, other, id)) out.push({ a: other, b: id, reasons });
    }
  }
  return out.sort((p, q) => strength({ id: '', reasons: q.reasons }) - strength({ id: '', reasons: p.reasons }));
}

/** People who are each other's partner, ancestor or descendant cannot be one person. */
export function duplicateBlocker(doc: TreeDoc, a: string, b: string): boolean {
  return a === b || partnersOf(doc, a).includes(b) || isDescendant(doc, a, b) || isDescendant(doc, b, a);
}

/** NIK used by more than one person. */
export function sharedNiks(doc: TreeDoc): string[][] {
  const by = new Map<string, string[]>();
  for (const id of doc.order) {
    const nik = doc.persons[id].nik;
    if (nik) by.set(nik, [...(by.get(nik) ?? []), id]);
  }
  return [...by.values()].filter((ids) => ids.length > 1);
}

// ---------------------------------------------------------------------------
// The merge
// ---------------------------------------------------------------------------

export type Link = { kind: 'same'; id: string } | { kind: 'new' } | { kind: 'skip' };
export type Choice = 'mine' | 'theirs' | 'both';

export const MERGE_FIELDS = [
  'givenName', 'surnameNow', 'surnameAtBirth', 'gender', 'birthDate', 'birthPlace', 'deceased', 'deathDate', 'deathPlace',
  'profession', 'facts', 'photoId', 'nik', 'religion', 'education', 'nationality',
] as const;
const MARRIAGE_FIELDS = ['marriageDate', 'divorced', 'divorceDate'] as const;
export type MergeField = (typeof MERGE_FIELDS)[number] | (typeof MARRIAGE_FIELDS)[number];

export interface MergeItem {
  /** Stable while other choices change. */
  key: string;
  /** `fill`: empty here, so theirs is preselected. `conflict`: both have a value, so mine is. */
  kind: 'fill' | 'conflict';
  /** `gallery`: one more photo, a choice of its own only in a review. */
  what: MergeField | 'parents' | 'partners' | 'gallery';
  /** The person (or the couple) this is about, as ids in the merged tree. */
  about: string[];
  mine: unknown;
  theirs: unknown;
  mineAt?: number;
  theirsAt?: number;
  /** Notes can keep both texts. */
  both?: true;
}

export interface MergeResult {
  doc: TreeDoc;
  items: MergeItem[];
  /** People added from the other tree (ids in the merged tree). */
  added: string[];
  /** People found in both. */
  matched: number;
  /** Ids in the other tree -> ids in the merged tree; whoever is left out is missing. */
  persons: Map<string, string>;
  families: Map<string, string>;
  /** Photos and documents to copy: from the other tree's id to the id here. */
  media: { from: string; to: string }[];
  /** The other tree has another title, background or manual layout. */
  otherLook: boolean;
  /** Children whose reviewed parents would make someone their own ancestor; left as they were. */
  impossible: string[];
}

export interface MergeOptions {
  links?: Record<string, Link>;
  choices?: Record<string, Choice>;
  /** Media of the other tree with the same bytes as one here. */
  sameMedia?: Map<string, string>;
  /** Also merge the hidden GEDCOM records. Slow on big files, so only when applying. */
  final?: boolean;
  /** Take the title, background and manual layout of the other tree. */
  look?: boolean;
  /** `a` and `b` are one tree: record numbers mean the same in both. */
  sameTree?: boolean;
  /** `b` holds what others propose: extra photos are chosen one by one, and one that is turned down stays out. */
  review?: boolean;
}

const uniq = <T,>(list: T[]): T[] => [...new Set(list)];
const partnerKey = (ids: string[]) => [...ids].sort().join(' ');
const isEmpty = (field: MergeField, v: unknown) => v === undefined || v === '' || v === false || (field === 'gender' && v === 'other');

export function mergeTrees(a: TreeDoc, b: TreeDoc, opts: MergeOptions = {}): MergeResult {
  const links = opts.links ?? {};
  const doc = clone(a);
  doc.media = { ...a.media };
  doc.gallery = { ...a.gallery };
  const items: MergeItem[] = [];
  const added: string[] = [];
  const impossible: string[] = [];
  const copies = new Map<string, string>();
  const same = sameByUid(a, b);
  const newPersonId = idAllocator(a, 'I');
  const newFamilyId = idAllocator(a, 'F');
  /** Ids in `b` -> ids in the merged tree; people left out are missing. */
  const persons = new Map<string, string>();
  const families = new Map<string, string>();
  const isNew = new Set<string>();

  const choose = (item: MergeItem): Choice => {
    items.push(item);
    return opts.choices?.[item.key] ?? (item.kind === 'fill' ? 'theirs' : 'mine');
  };

  const bringMedia = (id: string): string => {
    const item = b.media[id];
    if (!item) return '';
    if (opts.sameTree) return id;
    const have = opts.sameMedia?.get(id);
    if (have) {
      if (item.available && !doc.media[have].available) {
        doc.media[have] = { ...doc.media[have], available: true };
        copies.set(id, have);
      }
      return have;
    }
    const done = copies.get(id);
    if (done) return done;
    let to = id;
    for (let n = 1; doc.media[to]; n++) to = `G${n}`;
    const { background: _background, ...rest } = item;
    doc.media[to] = { ...rest, id: to } as MediaItem;
    copies.set(id, to);
    return to;
  };
  const addToGallery = (id: string, media: string[]) => {
    const main = doc.persons[id].photoId;
    const next = uniq([...(doc.gallery[id] ?? []), ...media]).filter((m) => m && m !== main);
    if (next.length) doc.gallery[id] = next;
    else delete doc.gallery[id];
  };

  // ---- People ----
  for (const bid of b.order) {
    const theirs = b.persons[bid];
    const link: Link = same[bid] ? { kind: 'same', id: same[bid] } : links[bid] ?? { kind: 'new' };
    if (link.kind === 'skip') continue;
    const target = link.kind === 'same' ? doc.persons[link.id] : undefined;
    if (!target) {
      const id = newPersonId();
      persons.set(bid, id);
      isNew.add(id);
      added.push(id);
      doc.persons[id] = { ...theirs, id, photoId: theirs.photoId && bringMedia(theirs.photoId) };
      doc.order.push(id);
      addToGallery(id, (b.gallery[bid] ?? []).map(bringMedia));
      continue;
    }
    const id = target.id;
    persons.set(bid, id);
    const next: Person = { ...target };
    const extraPhotos = opts.review ? [] : (b.gallery[bid] ?? []).map((m) => opts.sameTree ? m : bringMedia(m));
    for (const m of opts.review ? b.gallery[bid] ?? [] : []) {
      const here = opts.sameMedia?.get(m) ?? m;
      if (!b.media[m] || here === target.photoId || m === theirs.photoId || doc.gallery[id]?.includes(here)) continue;
      if (choose({ key: `${bid} gallery ${m}`, kind: 'fill', what: 'gallery', about: [id], mine: '', theirs: m, mineAt: target.updatedAt, theirsAt: theirs.updatedAt }) === 'theirs') extraPhotos.push(bringMedia(m));
    }
    let changed = false;
    for (const field of MERGE_FIELDS) {
      const mine = target[field];
      const raw = theirs[field];
      if (isEmpty(field, raw)) continue;
      const value = field === 'photoId' ? opts.sameMedia?.get(raw as string) ?? raw : raw;
      if (field === 'photoId' && opts.sameMedia?.has(raw as string)) bringMedia(raw as string);
      const identical = field === 'photoId' ? value === mine && (opts.sameTree || opts.sameMedia?.has(raw as string)) : value === mine;
      if (identical) continue;
      const kind = isEmpty(field, mine) ? 'fill' : 'conflict';
      const pick = choose({
        key: `${bid} ${field}`, kind, what: field, about: [id], mine, theirs: raw, mineAt: target.updatedAt, theirsAt: theirs.updatedAt,
        ...(field === 'facts' && kind === 'conflict' ? { both: true } : {}),
      });
      if (field === 'photoId') {
        // The photo that is not chosen stays with the person as an extra one; a proposal that is turned down does not.
        if (kind === 'conflict' && !(opts.review && pick === 'mine')) extraPhotos.push(pick === 'theirs' ? (mine as string) : bringMedia(raw as string));
        if (pick === 'theirs') next.photoId = bringMedia(raw as string);
      } else if (pick === 'both') next.facts = `${mine}\n\n${raw}`;
      else if (pick === 'theirs') Object.assign(next, { [field]: raw });
      if (pick !== 'mine') changed = true;
    }
    if (!next.deceased) {
      next.deathDate = '';
      if (next.deathPlace) next.deathPlace = '';
    }
    const aliases = uniq([...uidsOf(target), ...uidsOf(theirs)]).filter((u) => u !== target.uid);
    if (aliases.length !== (target.aliases ?? []).length) {
      next.aliases = aliases;
      changed = true;
    }
    if (changed) doc.persons[id] = next;
    if (extraPhotos.length) addToGallery(id, extraPhotos);
  }

  // ---- Families ----
  const byPartners = new Map<string, string>();
  const byUid = new Map<string, string>();
  const register = (f: Family) => {
    if (f.partners.length && !byPartners.has(partnerKey(f.partners))) byPartners.set(partnerKey(f.partners), f.id);
    for (const u of uidsOf(f)) if (!byUid.has(u)) byUid.set(u, f.id);
  };
  doc.familyOrder.forEach((id) => register(doc.families[id]));
  const absorbed = new Map<string, string>();
  const usedIds = new Set(doc.familyOrder);
  const put = (f: Family) => {
    doc.families[f.id] = f;
    register(f);
  };
  const live = (id: string | undefined): Family | undefined => (id ? doc.families[id] : undefined);

  const findFamily = (fb: Family, partners: string[], children: string[]): Family | undefined => {
    const uidHit = uidsOf(fb).map((u) => live(byUid.get(u))).find(Boolean);
    if (uidHit && partnerKey(uidHit.partners) === partnerKey(partners)) return uidHit;
    const exact = partners.length ? live(byPartners.get(partnerKey(partners))) : undefined;
    if (exact && partnerKey(exact.partners) === partnerKey(partners)) return exact;
    if (uidHit && uniq([...uidHit.partners, ...partners]).length <= 2) return uidHit;
    const known = children.filter((c) => !isNew.has(c));
    // The same children under one of these parents, or under none: the family is only recorded more fully here or there.
    for (const c of known) for (const f of parentFamilies(doc, c)) {
      const covers = f.partners.every((p) => partners.includes(p)) || partners.every((p) => f.partners.includes(p));
      if (covers && (partners.length > 0 && f.partners.length > 0 || known.filter((k) => f.children.includes(k)).length > 1)) return f;
    }
    return undefined;
  };

  for (const fbid of b.familyOrder) {
    const fb = b.families[fbid];
    const here = (ids: string[]) => uniq(ids.map((id) => persons.get(id)).filter((id): id is string => !!id));
    const partners = here(fb.partners).slice(0, 2);
    const children = here(fb.children).filter((c) => !partners.includes(c));
    // Leaving someone out can leave a family that no longer connects anybody.
    if (partners.length + children.length < 2 && !(fb.partners.length + fb.children.length < 2 && partners.length + children.length > 0)) continue;
    let target = findFamily(fb, partners, children);
    const before = target;
    const joining = target ? partners.filter((p) => !target!.partners.includes(p)) : partners;
    const couple = uniq([...(target?.partners ?? []), ...joining]);
    if (joining.length && couple.length === 2) {
      const known = couple.every((p) => !isNew.has(p));
      const anyKnown = couple.some((p) => !isNew.has(p));
      const full = anyKnown && couple.some((p) => partnerFamilies(doc, p).filter((f) => f.id !== target?.id).length >= MAX_PARTNER_FAMILIES);
      if (anyKnown && (full || couple.some((p) => isDescendant(doc, couple.find((q) => q !== p)!, p)) || joining.some((p) => target?.children.some((c) => isDescendant(doc, c, p))))) {
        impossible.push(...couple);
        continue;
      }
      if (known && !partnersOf(doc, couple[0]).includes(couple[1])) {
        const pick = choose({ key: `${fbid} partners`, kind: 'fill', what: 'partners', about: couple, mine: [], theirs: couple, mineAt: target?.updatedAt, theirsAt: fb.updatedAt });
        if (pick === 'mine') continue;
      }
    }
    if (!target) {
      const id = opts.sameTree && !usedIds.has(fbid) ? fbid : newFamilyId();
      usedIds.add(id);
      target = { ...fb, id, partners, children: [] };
      if (target.uid && byUid.has(target.uid)) delete target.uid;
      // Two people who were here already: what is said about their marriage is a proposal of its own.
      if (opts.review && partners.length === 2 && !partners.some((p) => isNew.has(p))) for (const field of MARRIAGE_FIELDS) {
        if (isEmpty(field, fb[field])) continue;
        if (choose({ key: `${fbid} ${field}`, kind: 'fill', what: field, about: partners, mine: undefined, theirs: fb[field], theirsAt: fb.updatedAt }) === 'mine') delete target[field];
      }
      doc.familyOrder.push(id);
      put(target);
    } else {
      const aliases = uniq([...uidsOf(target), ...uidsOf(fb)]).filter((u) => u !== target!.uid);
      if (joining.length || aliases.length !== (target.aliases ?? []).length) {
        target = { ...target, partners: couple, ...(aliases.length ? { aliases } : {}) };
        put(target);
      }
      const next = { ...target };
      let changed = false;
      for (const field of MARRIAGE_FIELDS) {
        if (isEmpty(field, fb[field]) || fb[field] === target[field]) continue;
        const kind = isEmpty(field, target[field]) ? 'fill' : 'conflict';
        const pick = choose({ key: `${fbid} ${field}`, kind, what: field, about: couple, mine: target[field], theirs: fb[field], mineAt: target.updatedAt, theirsAt: fb.updatedAt });
        if (pick === 'theirs') {
          Object.assign(next, { [field]: fb[field] });
          changed = true;
        }
      }
      if (!next.divorced && next.divorceDate) {
        delete next.divorceDate;
        changed = true;
      }
      if (changed) put((target = next));
    }
    families.set(fbid, target.id);

    for (const c of children) {
      const family = doc.families[target.id];
      if (family.children.includes(c)) continue;
      if (!isNew.has(c)) {
        const others = parentFamilies(doc, c).filter((f) => f.id !== family.id);
        const now = uniq(others.flatMap((f) => f.partners));
        if (!family.partners.length && others.length) continue;
        // This tree already says as much or more about the parents.
        if (now.length && partners.every((p) => now.includes(p)) && !now.every((p) => family.partners.includes(p))) continue;
        if (family.partners.some((p) => isDescendant(doc, c, p))) {
          impossible.push(c);
          continue;
        }
        const conflict = now.some((p) => !family.partners.includes(p));
        if (family.partners.length) {
          const pick = choose({ key: `${fbid} parents ${c}`, kind: conflict ? 'conflict' : 'fill', what: 'parents', about: [c], mine: now, theirs: family.partners, mineAt: others[0]?.updatedAt, theirsAt: fb.updatedAt });
          if (pick === 'mine') continue;
        }
        for (const f of others) {
          const left = { ...f, children: f.children.filter((x) => x !== c) };
          if (left.partners.length + left.children.length < 2) {
            delete doc.families[f.id];
            doc.familyOrder = doc.familyOrder.filter((x) => x !== f.id);
            absorbed.set(f.id, family.id);
          } else doc.families[f.id] = left;
        }
      }
      doc.families[family.id] = { ...doc.families[family.id], children: [...doc.families[family.id].children, c] };
    }
    // The children stayed with their other parents: a new family of one person says nothing.
    const left = doc.families[target.id];
    if (!before && left.partners.length + left.children.length < 2 && fb.partners.length + fb.children.length > 1) {
      delete doc.families[target.id];
      doc.familyOrder = doc.familyOrder.filter((x) => x !== target!.id);
      families.delete(fbid);
    }
  }

  // ---- Family card sources ----
  const sources: Record<string, KkSource> = { ...a.kkSources };
  for (const source of Object.values(b.kkSources ?? {})) {
    const have = sources[source.id];
    const known = new Set(have?.claims.map((c) => `${c.rowKey ?? ''} ${c.page} ${c.row}`));
    const claims = source.claims.flatMap((c) => {
      const personId = persons.get(c.personId);
      if (!personId || (!opts.sameTree && known.has(`${c.rowKey ?? ''} ${c.page} ${c.row}`))) return [];
      return [{ ...c, personId, fatherId: c.fatherId && persons.get(c.fatherId), motherId: c.motherId && persons.get(c.motherId) }];
    });
    const anchorId = persons.get(source.anchorId) ?? claims[0]?.personId;
    if (opts.sameTree) sources[source.id] = { ...source, anchorId: anchorId ?? source.anchorId, claims };
    else if (have) {
      // The document itself can be missing here: it is left out of a backup unless the user includes it.
      const missing = !have.mediaId || (!doc.media[have.mediaId]?.available && !!b.media[source.mediaId ?? '']?.available);
      const mediaId = (missing && source.mediaId && bringMedia(source.mediaId)) || have.mediaId;
      if (claims.length || mediaId !== have.mediaId) sources[source.id] = { ...have, ...(mediaId ? { mediaId } : {}), claims: [...have.claims, ...claims] };
    } else if (anchorId) {
      const mediaId = source.mediaId && bringMedia(source.mediaId);
      sources[source.id] = { ...source, anchorId, claims, mediaId: mediaId || undefined };
    }
  }
  if (Object.keys(sources).length) doc.kkSources = sources;
  const distinct = uniq([...(a.distinct ?? []), ...(b.distinct ?? [])]);
  if (distinct.length) doc.distinct = distinct;

  // ---- Title, background and manual layout ----
  const mapped = (mine: Record<string, number>, other: Record<string, number>, ids: Map<string, string>) => {
    const next = { ...mine };
    for (const [from, to] of ids) {
      delete next[to];
      if (other[from]) next[to] = other[from];
    }
    return next;
  };
  const manual = { personDx: mapped(a.manual.personDx, b.manual.personDx, persons), familyDy: mapped(a.manual.familyDy, b.manual.familyDy, families) };
  const sorted = (m: Record<string, number>) => JSON.stringify(Object.entries(m).filter(([, v]) => v).sort());
  const theirBackground = b.settings.background;
  const picture = theirBackground.kind === 'image' ? theirBackground.mediaId : undefined;
  const lookBackground = theirBackground.kind === 'image' ? { ...theirBackground, mediaId: opts.sameMedia?.get(theirBackground.mediaId) ?? theirBackground.mediaId } : theirBackground;
  const otherLook = !opts.sameTree && (a.title !== b.title || JSON.stringify(a.settings.background) !== JSON.stringify(lookBackground) || (!!picture && !opts.sameMedia?.has(picture))
    || sorted(manual.personDx) !== sorted(a.manual.personDx) || sorted(manual.familyDy) !== sorted(a.manual.familyDy));
  if (opts.look && otherLook) {
    doc.title = b.title;
    doc.manual = manual;
    if (theirBackground.kind !== 'image') doc.settings = { ...doc.settings, background: theirBackground };
    else if (b.media[theirBackground.mediaId]?.available) {
      const mediaId = bringMedia(theirBackground.mediaId);
      if (!a.media[mediaId]) doc.media[mediaId] = { ...doc.media[mediaId], background: true };
      doc.settings = { ...doc.settings, background: { ...theirBackground, mediaId } };
    }
  }

  if (opts.final) {
    const moved = (m: Map<string, string>) => (opts.sameTree ? new Map([...m].filter(([from, to]) => from !== to)) : m);
    doc.gedcomSource = mergeGedcomSource(a.gedcomSource, b.gedcomSource, { persons: moved(persons), families: moved(families), same: opts.sameTree, doc });
    if (absorbed.size && a.gedcomSource) doc.gedcomSource = mergeGedcomSource(doc.gedcomSource, doc.gedcomSource, { persons: new Map(), families: absorbed, same: true, doc });
    if (doc.gedcomSource === undefined) delete doc.gedcomSource;
  }
  return { doc, items, added, persons, families, matched: persons.size - added.length, media: [...copies].filter(([id]) => b.media[id].available).map(([from, to]) => ({ from, to })), otherLook, impossible: uniq(impossible) };
}

/** Merge person `drop` into `keep`, inside one tree. */
export function mergeDuplicate(doc: TreeDoc, keep: string, drop: string, opts: Pick<MergeOptions, 'choices' | 'final'> = {}): MergeResult {
  const base = removePersonUnchecked(doc, drop);
  if (base.focusId === drop) base.focusId = keep;
  const { [drop]: _gallery, ...gallery } = base.gallery;
  return mergeTrees({ ...base, gallery }, doc, { ...opts, sameTree: true, links: { [drop]: { kind: 'same', id: keep } } });
}
