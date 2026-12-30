import { describe, expect, it } from 'vitest';
import { importGedcom } from '../../src/gedcom/gedcom';
import { applyChanges, changesBetween } from '../../src/model/changes';
import { stampChanges } from '../../src/model/ids';
import { duplicateBlocker, mergeDuplicate } from '../../src/model/merge';
import {
  addChild, addParents, addPartner, addSibling, assignParents, childrenOf, deletePerson, hasParents, isDescendant, parentsOf, partnersOf, siblingsOf, updateFamily, updatePerson,
} from '../../src/model/relations';
import type { TreeDoc } from '../../src/model/types';

const BASE =
  '0 HEAD\n1 CHAR UTF-8\n' +
  '0 @I1@ INDI\n1 NAME Budi /Santoso/\n1 SEX M\n1 FAMS @F1@\n' +
  '0 @I2@ INDI\n1 NAME Siti /Aminah/\n1 SEX F\n1 FAMS @F1@\n' +
  '0 @I3@ INDI\n1 NAME Dewi /Santoso/\n1 SEX F\n1 BIRT\n2 DATE 1980\n1 FAMC @F1@\n' +
  '0 @I4@ INDI\n1 NAME Joko /Santoso/\n1 SEX M\n1 FAMC @F1@\n' +
  '0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 CHIL @I3@\n1 CHIL @I4@\n1 MARR\n2 DATE 1975\n0 TRLR\n';
const base = () => ({ ...importGedcom(BASE, 'Keluarga').doc, gedcomSource: undefined });
let clock = 1000;
const edit = (doc: TreeDoc, fn: (d: TreeDoc) => TreeDoc) => stampChanges(doc, fn(doc), ++clock);
const named = (doc: TreeDoc, name: string) => doc.order.filter((id) => doc.persons[id].givenName === name);
const names = (doc: TreeDoc, ids: string[]) => ids.map((id) => doc.persons[id].givenName).sort();
const add = (doc: TreeDoc, who: string, name: string, how: (d: TreeDoc, id: string) => { doc: TreeDoc; select: string | null }) =>
  edit(doc, (d) => {
    const r = how(d, who);
    return updatePerson(r.doc, r.select!, { givenName: name });
  });
const child = (d: TreeDoc, id: string) => addChild(d, id, { kind: 'single' });

/** What a tree says, without its local numbers and times. */
const content = (doc: TreeDoc) => ({
  people: doc.order
    .map((id) => {
      const { id: _id, uid, aliases, updatedAt: _at, ...fields } = doc.persons[id];
      return [uid, (aliases ?? []).slice().sort(), JSON.stringify(Object.entries(fields).filter(([, v]) => v !== '' && v !== undefined).sort())];
    })
    .sort(),
  families: doc.familyOrder
    .filter((id) => doc.families[id].partners.length + doc.families[id].children.length > 1)
    .map((id) => {
      const f = doc.families[id];
      const uids = (ids: string[]) => ids.map((x) => doc.persons[x].uid!).sort().join();
      return [uids(f.partners), uids(f.children), f.marriageDate ?? '', !!f.divorced, f.divorceDate ?? ''].join('|');
    })
    .sort(),
});
const kin = (doc: TreeDoc, id: string) => [...parentsOf(doc, id), ...partnersOf(doc, id), ...childrenOf(doc, id), ...siblingsOf(doc, id)];
const consistent = (doc: TreeDoc) => {
  expect(doc.order.slice().sort()).toEqual(Object.keys(doc.persons).sort());
  expect(doc.familyOrder.slice().sort()).toEqual(Object.keys(doc.families).sort());
  expect(doc.persons[doc.focusId]).toBeDefined();
  const uids = Object.values(doc.persons).flatMap((p) => [p.uid!, ...(p.aliases ?? [])]);
  expect(new Set(uids).size).toBe(uids.length);
  for (const f of Object.values(doc.families)) {
    const members = [...f.partners, ...f.children];
    expect(f.partners.length).toBeLessThanOrEqual(2);
    expect(members.length).toBeGreaterThan(0);
    expect(new Set(members).size).toBe(members.length);
    for (const id of members) expect(doc.persons[id]).toBeDefined();
  }
  for (const id of doc.order) for (const c of childrenOf(doc, id)) expect(isDescendant(doc, c, id)).toBe(false);
};

describe('changes in a shared copy', () => {
  it('finds nothing in an untouched copy and returns the same tree', () => {
    const doc = base();
    expect(changesBetween(doc, base())).toEqual([]);
    expect(applyChanges(doc, doc, base()).doc).toBe(doc);
  });

  it('keeps the work of two relatives who saved at the same time', () => {
    const start = base();
    const ani = add(edit(start, (d) => updatePerson(d, 'I1', { profession: 'Guru' })), 'I3', 'Rara', child);
    const bayu = add(edit(start, (d) => updatePerson(d, 'I1', { birthPlace: 'Malang' })), 'I4', 'Seno', child);
    const { doc, clashes } = applyChanges(bayu, start, ani);
    consistent(doc);
    expect(clashes).toEqual([]);
    expect(doc.persons.I1).toMatchObject({ profession: 'Guru', birthPlace: 'Malang' });
    expect(names(doc, childrenOf(doc, 'I3'))).toEqual(['Rara']);
    expect(names(doc, childrenOf(doc, 'I4'))).toEqual(['Seno']);
    expect(content(applyChanges(ani, start, bayu).doc)).toEqual(content(doc));
    // Once more changes nothing.
    expect(applyChanges(doc, start, ani).done).toEqual([]);
  });

  it('lets the newest of two answers win and reports the other', () => {
    const start = base();
    const early = edit(start, (d) => updatePerson(d, 'I1', { birthDate: '1950' }));
    const late = edit(start, (d) => updatePerson(d, 'I1', { birthDate: '1951' }));
    const key = `${start.persons.I1.uid} birthDate`;
    const one = applyChanges(early, start, late);
    expect(one.doc.persons.I1.birthDate).toBe('1951');
    expect(one.clashes).toEqual([{ key, won: true, value: '1950', at: early.persons.I1.updatedAt }]);
    const two = applyChanges(late, start, early);
    expect(two.doc.persons.I1.birthDate).toBe('1951');
    expect(two.clashes).toEqual([{ key, won: false, value: '1950', at: early.persons.I1.updatedAt }]);
    expect(applyChanges(late, start, early, { force: true }).doc.persons.I1.birthDate).toBe('1950');
    // The time of the field itself counts when it is known: the person was changed later for another reason.
    expect(applyChanges(late, start, early, { changedAt: () => 1 }).doc.persons.I1.birthDate).toBe('1950');
  });

  it('keeps a person one relative deleted while another worked on them', () => {
    const start = base();
    const gone = edit(start, (d) => deletePerson(d, 'I3').doc);
    const edited = edit(start, (d) => updatePerson(d, 'I3', { profession: 'Bidan' }));
    for (const doc of [applyChanges(gone, start, edited).doc, applyChanges(edited, start, gone).doc]) {
      consistent(doc);
      expect(doc.persons[named(doc, 'Dewi')[0]].profession).toBe('Bidan');
      expect(names(doc, parentsOf(doc, named(doc, 'Dewi')[0]))).toEqual(['Budi', 'Siti']);
    }
    const parent = add(start, 'I3', 'Rara', child);
    for (const doc of [applyChanges(gone, start, parent).doc, applyChanges(parent, start, gone).doc]) {
      consistent(doc);
      expect(names(doc, parentsOf(doc, named(doc, 'Rara')[0]))).toContain('Dewi');
    }
    expect(named(applyChanges(edit(start, (d) => updatePerson(d, 'I1', { profession: 'Guru' })), start, gone).doc, 'Dewi')).toEqual([]);
  });

  it('gives both partners a place when two relatives add one to the same person', () => {
    const start = base();
    const a = add(start, 'I3', 'Agus', addPartner);
    const b = add(start, 'I3', 'Bagas', addPartner);
    const { doc } = applyChanges(a, start, b);
    consistent(doc);
    expect(names(doc, partnersOf(doc, 'I3'))).toEqual(['Agus', 'Bagas']);
    // Also when the partner joins a family that was waiting for one.
    const single = add(start, 'I3', 'Rara', child);
    const c = add(single, 'I3', 'Agus', addPartner);
    const d = add(single, 'I3', 'Bagas', addPartner);
    const one = applyChanges(c, single, d).doc;
    consistent(one);
    expect(names(one, partnersOf(one, 'I3'))).toEqual(['Agus', 'Bagas']);
    expect(applyChanges(one, single, d).done).toEqual([]);
  });

  it('never makes someone their own ancestor', () => {
    const start = base();
    const link = (parent: string, kid: string) => (d: TreeDoc): TreeDoc => ({ ...d, families: { ...d.families, F9: { id: 'F9', partners: [parent], children: [kid] } }, familyOrder: [...d.familyOrder, 'F9'] });
    const a = edit(start, link('I3', 'I4'));
    const b = edit(start, link('I4', 'I3'));
    consistent(applyChanges(a, start, b).doc);
    consistent(applyChanges(b, start, a).doc);
  });

  it('follows people who were merged', () => {
    const start = add(base(), 'I1', 'Dewi S.', (d, id) => addChild(d, id, { kind: 'withPartner', partnerId: 'I2' }));
    const extra = named(start, 'Dewi S.')[0];
    const merged = edit(start, (d) => mergeDuplicate(d, 'I3', extra, { final: true }).doc);
    const filled = edit(start, (d) => updatePerson(d, extra, { profession: 'Bidan' }));
    const into = applyChanges(merged, start, filled).doc;
    consistent(into);
    expect(into.persons.I3.profession).toBe('Bidan');
    const other = applyChanges(add(start, extra, 'Rara', child), start, merged).doc;
    consistent(other);
    expect(other.order.filter((id) => other.persons[id].givenName.startsWith('Dewi'))).toHaveLength(1);
    expect(names(other, childrenOf(other, named(other, 'Dewi')[0] ?? named(other, 'Dewi S.')[0]))).toEqual(['Rara']);
  });

  it('brings photos along, and only from the side that added them', () => {
    const start = base();
    const media = { Mabc: { id: 'Mabc', fileName: 'a.jpg', mime: 'image/jpeg', sourcePath: '', available: true } };
    const a = { ...edit(start, (d) => updatePerson(d, 'I1', { photoId: 'Mabc' })), media, gallery: { I2: ['Mabc'] } };
    const { doc } = applyChanges(edit(start, (d) => updatePerson(d, 'I2', { profession: 'Guru' })), start, a);
    expect(doc.persons.I1.photoId).toBe('Mabc');
    expect(doc.gallery.I2).toEqual(['Mabc']);
    expect(doc.media.Mabc).toBeDefined();
  });

  it('never carries a NIK', () => {
    const start = base();
    const withNik = add(edit(start, (d) => updatePerson(d, 'I1', { nik: '0000000000000001' })), 'I1', 'Baru', child);
    const other = { ...withNik, persons: { ...withNik.persons, [named(withNik, 'Baru')[0]]: { ...withNik.persons[named(withNik, 'Baru')[0]], nik: '0000000000000002' } } };
    expect(JSON.stringify(applyChanges(start, start, other).doc)).not.toContain('000000000000000');
    expect(JSON.stringify(changesBetween(start, other))).not.toContain('000000000000000');
  });

  it('loses nothing in 400 random pairs of versions, in either order', () => {
    let seed = 7;
    const random = (n: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return (seed >>> 8) % n;
    };
    let n = 0;
    let merging = false;
    const step = (doc: TreeDoc): TreeDoc => {
      const id = doc.order[random(doc.order.length)];
      const name = `P${++n}`;
      switch (random(11)) {
        case 0: return add(doc, id, name, child);
        case 1: return add(doc, id, name, addPartner);
        case 2: return add(doc, id, name, addSibling);
        case 3: return hasParents(doc, id) ? doc : add(doc, id, name, addParents);
        case 4: try { return edit(doc, (d) => deletePerson(d, id).doc); } catch { return doc; }
        case 5: return doc.familyOrder.length ? edit(doc, (d) => updateFamily(d, d.familyOrder[random(d.familyOrder.length)], { marriageDate: `${1900 + n}` })) : doc;
        case 6: return edit(doc, (d) => updatePerson(d, id, { deceased: !d.persons[id].deceased }));
        case 7: {
          const to = doc.familyOrder.map((f) => doc.families[f].partners).filter((ps) => ps.length && !ps.some((p) => isDescendant(doc, id, p)));
          return to.length ? edit(doc, (d) => assignParents(d, id, to[random(to.length)], true)) : doc;
        }
        case 8: {
          if (!merging) return doc;
          const same = doc.order.filter((o) => o !== id && !duplicateBlocker(doc, id, o));
          return same.length ? edit(doc, (d) => mergeDuplicate(d, id, same[random(same.length)], { final: true }).doc) : doc;
        }
        default: return edit(doc, (d) => updatePerson(d, id, { [['profession', 'birthPlace', 'facts'][random(3)]]: name }));
      }
    };
    const run = (doc: TreeDoc, times: number) => { for (let i = 0; i < times; i++) doc = step(doc); return doc; };
    for (let round = 0; round < 400; round++) {
      // Merging one person into two different people has no single right answer, so then the order may matter.
      merging = round % 2 === 1;
      const start = run(base(), 4);
      const a = run(start, 1 + random(6));
      const b = run(start, 1 + random(6));
      expect(content(applyChanges(start, start, a).doc), `round ${round}: replay`).toEqual(content(a));
      const ab = applyChanges(b, start, a);
      const ba = applyChanges(a, start, b);
      consistent(ab.doc);
      consistent(ba.doc);
      if (!merging) expect(ab.doc.order.map((id) => ab.doc.persons[id].uid).sort(), `round ${round}: people`).toEqual(ba.doc.order.map((id) => ba.doc.persons[id].uid).sort());
      if (!merging) expect(content(ab.doc).people, `round ${round}: fields`).toEqual(content(ba.doc).people);
      if (!merging) expect(applyChanges(ab.doc, start, a).done, `round ${round}: twice`).toEqual([]);
      // Everyone either of them added is there, with a value for everything that was filled in.
      const old = new Set(start.order.map((id) => start.persons[id].uid));
      const find = (uid: string) => ab.doc.order.find((id) => ab.doc.persons[id].uid === uid || ab.doc.persons[id].aliases?.includes(uid));
      for (const side of [a, b]) for (const id of side.order) {
        const uid = side.persons[id].uid!;
        if (old.has(uid)) continue;
        expect(find(uid), `round ${round}: ${side.persons[id].givenName} lost`).toBeDefined();
        // ... and not cut loose from the family.
        if (kin(side, id).length) expect(kin(ab.doc, find(uid)!).length, `round ${round}: ${side.persons[id].givenName} alone`).toBeGreaterThan(0);
      }
    }
  });
});
