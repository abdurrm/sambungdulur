/**
 * Identity across copies. `I1`/`F1` only mean something inside one tree (they are the GEDCOM numbers), so every
 * tree, person and family also carries a `uid` that stays the same in every copy (docs/adr/0005).
 */
import type { Family, Person, TreeDoc } from './types';

const TREE_UID = /^[0-9a-f]{32}$/;

export function newUid(): string {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** 128-bit hash (cyrb128). Not a secret: it only has to give the same uid for the same text. */
export function hashUid(text: string): string {
  let h1 = 1779033703;
  let h2 = 3144134277;
  let h3 = 1013904242;
  let h4 = 2773480762;
  for (let i = 0; i < text.length; i++) {
    const k = text.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  return [h1, h2 ^ h1, h3 ^ h1, h4 ^ h1].map((h) => (h >>> 0).toString(16).padStart(8, '0')).join('');
}

/**
 * What a tree without uids is recognised by. A fixed list of fields, so later versions compute the same value.
 * NIK is left out: a uid travels in share copies, and a known hash would let someone guess the number.
 */
function contentOf(doc: TreeDoc): string {
  return JSON.stringify([
    doc.order.map((id) => doc.persons[id]).map((p) => [
      p.id, p.givenName, p.surnameNow, p.surnameAtBirth, p.gender, p.birthDate, p.birthPlace, p.deceased, p.deathDate,
      p.profession, p.facts, p.religion ?? '', p.education ?? '', p.nationality ?? '',
    ]),
    doc.familyOrder.map((id) => doc.families[id]).map((f) => [f.id, f.partners, f.children]),
  ]);
}

/**
 * Give every record without a usable uid one (data from v1.1 and older, GEDCOM without _UID). The same content
 * always gets the same uids, so opening one old file twice, or on two devices, is recognised as one tree.
 */
export function ensureIds(doc: TreeDoc): TreeDoc {
  const missing = <T extends Person | Family>(records: T[]): T[] => {
    const seen = new Set<string>();
    return records.filter((r) => {
      const ok = typeof r.uid === 'string' && r.uid.length > 0 && r.uid.length <= 64 && !seen.has(r.uid);
      if (ok) seen.add(r.uid!);
      return !ok;
    });
  };
  const persons = missing(doc.order.map((id) => doc.persons[id]));
  const families = missing(doc.familyOrder.map((id) => doc.families[id]));
  const treeOk = TREE_UID.test(doc.uid ?? '');
  if (treeOk && !persons.length && !families.length) return doc;
  // Everybody starts from the same three-person tree: two people's starter trees are not copies of each other.
  const starter = doc.starter || (doc.origin === 'default' && doc.order.length <= 3);
  const seed = starter ? newUid() : hashUid(contentOf(doc));
  return {
    ...doc,
    uid: treeOk ? doc.uid : seed,
    persons: { ...doc.persons, ...Object.fromEntries(persons.map((p) => [p.id, { ...p, uid: hashUid(`${seed} person ${p.id}`) }])) },
    families: { ...doc.families, ...Object.fromEntries(families.map((f) => [f.id, { ...f, uid: hashUid(`${seed} family ${f.id}`) }])) },
  };
}

function sameRecord(a: Person | Family, b: Person | Family): boolean {
  const x = a as unknown as Record<string, unknown>;
  const y = b as unknown as Record<string, unknown>;
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => {
    if (k === 'uid' || k === 'updatedAt' || x[k] === y[k]) return true;
    const p = x[k];
    const q = y[k];
    return Array.isArray(p) && Array.isArray(q) && p.length === q.length && p.every((v, i) => v === q[i]);
  });
}

/** After an edit: new records get a uid, and new or changed ones the time of the change. */
export function stampChanges(before: TreeDoc, after: TreeDoc, now = Date.now()): TreeDoc {
  const stamp = <T extends Person | Family>(old: Record<string, T>, cur: Record<string, T>): Record<string, T> => {
    if (old === cur) return cur;
    let out = cur;
    for (const id of Object.keys(cur)) {
      const was = old[id];
      const is = cur[id];
      if (was === is) continue;
      const same = was && was.uid === is.uid && sameRecord(was, is);
      const next = same ? was : { ...is, uid: is.uid ?? newUid(), updatedAt: was ? now : is.updatedAt ?? now };
      if (out === cur) out = { ...cur };
      out[id] = next;
    }
    return out;
  };
  const persons = stamp(before.persons, after.persons);
  const families = stamp(before.families, after.families);
  return persons === after.persons && families === after.families ? after : { ...after, persons, families };
}
