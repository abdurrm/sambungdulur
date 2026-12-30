import { describe, expect, it } from 'vitest';
import { exportGedcom, importGedcom, upgradeTree } from '../../src/gedcom/gedcom';
import { buildSambung, parseSambung } from '../../src/io/sambungFile';
import { createDefaultTree } from '../../src/model/defaultTree';
import { exportBranch } from '../../src/model/exportBranch';
import { ensureIds, stampChanges } from '../../src/model/ids';
import { findDuplicates, matchPeople, mergeDuplicate, mergeTrees, pairKey, sharedNiks, type Link } from '../../src/model/merge';
import { addChild, addPartner, addSibling, childrenOf, deletePerson, parentsOf, partnersOf, updateFamily, updatePerson } from '../../src/model/relations';
import type { TreeDoc } from '../../src/model/types';

const ged = (body: string) => `0 HEAD\n1 CHAR UTF-8\n${body}0 TRLR\n`;
const BASE = ged(
  `0 @I1@ INDI\n1 NAME Budi /Santoso/\n1 SEX M\n1 BIRT\n2 DATE 1 JAN 1950\n2 SOUR @S1@\n1 RESI\n2 PLAC Malang\n1 FAMS @F1@\n` +
    `0 @I2@ INDI\n1 NAME Siti /Aminah/\n1 SEX F\n1 FAMS @F1@\n` +
    `0 @I3@ INDI\n1 NAME Dewi /Santoso/\n1 SEX F\n1 BIRT\n2 DATE 1980\n1 FAMC @F1@\n` +
    `0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 CHIL @I3@\n1 MARR\n2 DATE 5 MAY 1975\n2 PLAC Surabaya\n` +
    `0 @S1@ SOUR\n1 TITL Buku keluarga\n`,
);
const base = () => importGedcom(BASE, 'Keluarga').doc;
let clock = 1000;
/** An edit as the app makes it: relation change plus uid and time. */
const edit = (doc: TreeDoc, fn: (d: TreeDoc) => TreeDoc) => stampChanges(doc, fn(doc), ++clock);
const named = (doc: TreeDoc, name: string) => doc.order.filter((id) => doc.persons[id].givenName === name);
const consistent = (doc: TreeDoc) => {
  expect(doc.order.slice().sort()).toEqual(Object.keys(doc.persons).sort());
  expect(doc.familyOrder.slice().sort()).toEqual(Object.keys(doc.families).sort());
  const uids = [...Object.values(doc.persons).flatMap((p) => [p.uid!, ...(p.aliases ?? [])])];
  expect(new Set(uids).size).toBe(uids.length);
  for (const f of Object.values(doc.families)) for (const id of [...f.partners, ...f.children]) expect(doc.persons[id]).toBeDefined();
};

describe('unique ids', () => {
  it('gives old data the same ids every time, and different trees different ones', () => {
    expect(base().uid).toMatch(/^[0-9a-f]{32}$/);
    expect(base()).toEqual(base());
    expect(new Set(Object.values(base().persons).map((p) => p.uid)).size).toBe(3);
    const other = importGedcom(BASE.replace('1950', '1951')).doc;
    expect(other.uid).not.toBe(base().uid);
  });
  it('never treats two starter trees as copies of each other', () => {
    expect(ensureIds(createDefaultTree()).uid).not.toBe(ensureIds(createDefaultTree()).uid);
    const { starter: _starter, ...old } = createDefaultTree(); // v1.0 had no marker
    expect(ensureIds(old).persons.I1.uid).not.toBe(ensureIds(old).persons.I1.uid);
  });
  it('does not let a share copy give the NIK away through the ids', () => {
    const plain = importGedcom(BASE).doc;
    const withNik = importGedcom(BASE.replace('1 SEX M\n', '1 SEX M\n1 _NIK 0000000000000001\n')).doc;
    expect(withNik.persons.I1.nik).toBe('0000000000000001');
    expect(withNik.uid).toBe(plain.uid);
  });
  it('uses _UID from GEDCOM, and repairs one that is used twice', () => {
    const doc = importGedcom(ged('0 @I1@ INDI\n1 NAME A //\n1 _UID AB12\n0 @I2@ INDI\n1 NAME B //\n1 _UID AB12\n')).doc;
    expect(doc.persons.I1.uid).toBe('AB12');
    expect(doc.persons.I2.uid).toMatch(/^[0-9a-f]{32}$/);
  });
  it('marks only what changed', () => {
    const before = base();
    const after = stampChanges(before, updatePerson(before, 'I1', { profession: 'Guru' }), 42);
    expect(after.persons.I1.updatedAt).toBe(42);
    expect(after.persons.I2).toBe(before.persons.I2);
    const added = stampChanges(after, addChild(after, 'I3', { kind: 'single' }).doc, 43);
    expect(added.persons.I4).toMatchObject({ updatedAt: 43, uid: expect.stringMatching(/^[0-9a-f]{32}$/) });
    expect(stampChanges(before, updatePerson(before, 'I1', { profession: '' }), 44).persons.I1).toBe(before.persons.I1);
  });
  it('survives a .sambung file; a branch is another tree with the same people', () => {
    const doc = base();
    const back = parseSambung(buildSambung(doc, new Map())).doc;
    expect(back.uid).toBe(doc.uid);
    expect(back.persons.I1.uid).toBe(doc.persons.I1.uid);
    const branch = exportBranch(doc, 'I1');
    expect(branch.uid).not.toBe(doc.uid);
    expect(branch.uid).toBe(exportBranch(doc, 'I1').uid);
    expect(branch.persons.I1.uid).toBe(doc.persons.I1.uid);
  });
  it('keeps the number of a deleted person taken while its GEDCOM record exists', () => {
    const doc = deletePerson(base(), 'I3').doc;
    expect(addSibling(doc, 'I1').doc.persons.I3).toBeUndefined();
  });
});

describe('new fields in GEDCOM', () => {
  const SRC = ged(
    '0 @I1@ INDI\n1 NAME A //\n1 SEX M\n1 DEAT\n2 DATE 1990\n2 PLAC Solo\n1 FAMS @F1@\n0 @I2@ INDI\n1 NAME B //\n1 SEX F\n1 FAMS @F1@\n' +
      '0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARR\n2 DATE 1970\n2 PLAC Solo\n1 DIV Y\n2 DATE 1980\n',
  );
  it('reads them and writes the file back byte for byte', () => {
    const { doc } = importGedcom(SRC);
    expect(doc.persons.I1.deathPlace).toBe('Solo');
    expect(doc.families.F1).toMatchObject({ marriageDate: '1970', divorced: true, divorceDate: '1980' });
    expect(exportGedcom(doc)).toBe(SRC);
  });
  it('writes changes and keeps the parts it does not show', () => {
    const { doc } = importGedcom(SRC);
    const out = exportGedcom(updateFamily(updatePerson(doc, 'I1', { deathPlace: 'Klaten' }), 'F1', { marriageDate: '2 FEB 1971', divorced: false }));
    expect(out).toContain('2 DATE 1990\n2 PLAC Klaten');
    expect(out).toContain('1 MARR\n2 DATE 2 FEB 1971\n2 PLAC Solo');
    expect(out).not.toContain('DIV');
  });
  it('round-trips them for people made in the app', () => {
    let doc = ensureIds(createDefaultTree());
    doc = updateFamily(updatePerson(doc, 'I2', { deceased: true, deathPlace: 'Blitar' }), 'F1', { marriageDate: '1990', divorced: true });
    const back = importGedcom(exportGedcom(doc)).doc;
    expect(back.persons.I2).toMatchObject({ deceased: true, deathPlace: 'Blitar', uid: doc.persons.I2.uid });
    expect(back.families.F1).toMatchObject({ marriageDate: '1990', divorced: true, uid: doc.families.F1.uid });
    expect(back.families.F1.divorceDate).toBeUndefined();
  });
});

describe('a tree from v1.1', () => {
  const text = BASE.replace('1 NAME Budi /Santoso/\n1 SEX M\n', '1 NAME Budi /Santoso/\n1 SEX M\n1 DEAT\n2 DATE 2001\n2 PLAC Kediri\n').replace(
    '2 PLAC Surabaya\n', '2 PLAC Surabaya\n1 DIV\n2 DATE 1990\n',
  );
  /** What v1.1 stored: no ids, and the new fields only in the GEDCOM source. */
  const old = (): TreeDoc => {
    const d = structuredClone(importGedcom(text).doc);
    delete d.uid;
    for (const p of Object.values(d.persons)) (delete p.uid, delete p.deathPlace);
    for (const f of Object.values(d.families)) (delete f.uid, delete f.marriageDate, delete f.divorced, delete f.divorceDate);
    return d;
  };
  it('keeps place of death, marriage date and divorce from its GEDCOM source', () => {
    const doc = upgradeTree(old());
    expect(doc.persons.I1.deathPlace).toBe('Kediri');
    expect(doc.families.F1).toMatchObject({ marriageDate: '5 MAY 1975', divorced: true, divorceDate: '1990' });
    expect(exportGedcom(doc)).toBe(text);
    expect(doc.uid).toBe(importGedcom(text).doc.uid);
  });
  it('does not bring back what was cleared in this version', () => {
    const doc = upgradeTree(old());
    const cleared = updateFamily(updatePerson(doc, 'I1', { deathPlace: '' }), 'F1', { marriageDate: '', divorced: false, divorceDate: '' });
    const again = upgradeTree(structuredClone(cleared));
    expect(again.persons.I1.deathPlace).toBeFalsy();
    expect(exportGedcom(again)).not.toMatch(/Kediri|5 MAY 1975|DIV/);
  });
  it('gives a new person or couple nothing from the deleted one whose number they got', () => {
    const d = old();
    d.persons.I1 = { ...d.persons.I1, givenName: 'Joko', surnameAtBirth: 'Lain', surnameNow: '', birthDate: '', birthPlace: '', deathDate: '' };
    d.persons.I4 = { ...d.persons.I2, id: 'I4', givenName: 'Rani' };
    d.order.push('I4');
    d.families = { F1: { id: 'F1', partners: ['I4'], children: [] } };
    const doc = upgradeTree(d);
    expect(doc.persons.I1.deathPlace).toBeUndefined();
    expect(doc.families.F1.marriageDate).toBeUndefined();
  });
  it('keeps a place of death that is all a record has', () => {
    const d = importGedcom(ged('0 @I1@ INDI\n1 DEAT\n2 PLAC Kediri\n')).doc;
    delete d.uid;
    delete d.persons.I1.deathPlace;
    expect(upgradeTree(d).persons.I1.deathPlace).toBe('Kediri');
  });
  it('still opens when the source cannot be read', () => {
    expect(upgradeTree({ ...old(), gedcomSource: 5 as unknown as string }).persons.I1.uid).toBeTruthy();
  });
});

describe('merging two copies', () => {
  it('is a no-op for an identical copy', () => {
    const r = mergeTrees(base(), base(), { final: true });
    expect(r).toMatchObject({ items: [], added: [], matched: 3, impossible: [] });
    expect(r.doc.gedcomSource).toBe(BASE);
    expect(stampChanges(base(), r.doc).persons).toEqual(base().persons);
  });

  it('brings together two copies that both added people under the same number', () => {
    const mine = edit(base(), (d) => updatePerson(addChild(d, 'I3', { kind: 'single' }).doc, 'I4', { givenName: 'Rani' }));
    const theirs = edit(base(), (d) => updatePerson(addSibling(d, 'I3').doc, 'I4', { givenName: 'Joko' }));
    expect(named(mine, 'Rani')).toEqual(named(theirs, 'Joko')); // the clash
    const r = mergeTrees(mine, theirs, { final: true });
    consistent(r.doc);
    expect(r.items).toEqual([]);
    expect(r.doc.order).toHaveLength(5);
    const [joko] = named(r.doc, 'Joko');
    expect(parentsOf(r.doc, joko)).toEqual(['I1', 'I2']);
    expect(childrenOf(r.doc, 'I3')).toEqual(named(r.doc, 'Rani'));
    // Merging the same copy again finds nothing new.
    expect(mergeTrees(r.doc, theirs)).toMatchObject({ items: [], added: [] });
    // And the other way round gives the same people.
    expect(mergeTrees(theirs, mine).doc.order).toHaveLength(5);
  });

  it('keeps my value, fills my empty ones, and lets each be changed', () => {
    const mine = edit(base(), (d) => updatePerson(d, 'I1', { profession: 'Guru', facts: 'Satu' }));
    const theirs = edit(base(), (d) => updatePerson(d, 'I1', { profession: 'Petani', birthPlace: 'Blitar', facts: 'Dua', deceased: true, deathDate: '2001' }));
    const first = mergeTrees(mine, theirs);
    expect(first.items.map((i) => [i.what, i.kind])).toEqual([
      ['birthPlace', 'fill'], ['deceased', 'fill'], ['deathDate', 'fill'], ['profession', 'conflict'], ['facts', 'conflict'],
    ]);
    expect(first.items[0]).toMatchObject({ mineAt: mine.persons.I1.updatedAt, theirsAt: theirs.persons.I1.updatedAt });
    expect(first.doc.persons.I1).toMatchObject({ profession: 'Guru', birthPlace: 'Blitar', deceased: true, deathDate: '2001', facts: 'Satu' });
    const second = mergeTrees(mine, theirs, { choices: { 'I1 profession': 'theirs', 'I1 birthPlace': 'mine', 'I1 facts': 'both', 'I1 deceased': 'mine' } });
    expect(second.doc.persons.I1).toMatchObject({ profession: 'Petani', birthPlace: '', deceased: false, deathDate: '', facts: 'Satu\n\nDua' });
    expect(second.items.map((i) => i.key)).toEqual(first.items.map((i) => i.key));
  });

  it('merges marriage data and a parent only the other copy knows', () => {
    const single = importGedcom(ged('0 @I1@ INDI\n1 NAME A /X/\n1 _UID a\n0 @I2@ INDI\n1 NAME C /X/\n1 _UID c\n0 @F1@ FAM\n1 HUSB @I1@\n1 CHIL @I2@\n')).doc;
    const both = importGedcom(ged('0 @I1@ INDI\n1 NAME A /X/\n1 _UID a\n0 @I2@ INDI\n1 NAME C /X/\n1 _UID c\n0 @I3@ INDI\n1 NAME B /Y/\n1 SEX F\n1 _UID b\n0 @F7@ FAM\n1 HUSB @I1@\n1 WIFE @I3@\n1 CHIL @I2@\n1 MARR\n2 DATE 1960\n')).doc;
    const r = mergeTrees(single, both);
    consistent(r.doc);
    expect(r.doc.familyOrder).toHaveLength(1);
    expect(r.doc.families.F1).toMatchObject({ marriageDate: '1960', children: ['I2'] });
    expect(r.doc.families.F1.partners).toHaveLength(2);
    // The fuller copy learns nothing from the poorer one.
    expect(mergeTrees(both, single)).toMatchObject({ items: [], added: [] });
  });

  it('asks about parents that disagree, and refuses a circle', () => {
    const people = (...fams: string[]) =>
      importGedcom(ged(['a', 'b', 'c'].map((u, i) => `0 @I${i + 1}@ INDI\n1 NAME ${u} /X/\n1 _UID ${u}\n`).join('') + fams.join(''))).doc;
    const mine = people('0 @F1@ FAM\n1 HUSB @I1@\n1 CHIL @I3@\n');
    const theirs = people('0 @F1@ FAM\n1 HUSB @I2@\n1 CHIL @I3@\n');
    const r = mergeTrees(mine, theirs);
    expect(r.items).toMatchObject([{ what: 'parents', kind: 'conflict', about: ['I3'], mine: ['I1'], theirs: ['I2'] }]);
    expect(parentsOf(r.doc, 'I3')).toEqual(['I1']);
    const other = mergeTrees(mine, theirs, { choices: { [r.items[0].key]: 'theirs' } });
    consistent(other.doc);
    expect(parentsOf(other.doc, 'I3')).toEqual(['I2']);
    const reversed = people('0 @F1@ FAM\n1 HUSB @I3@\n1 CHIL @I1@\n');
    const circle = mergeTrees(mine, reversed);
    expect(circle.impossible.length).toBeGreaterThan(0);
    expect(parentsOf(circle.doc, 'I1')).toEqual([]);
  });

  it('suggests, but never links by itself, people without a shared id', () => {
    const mine = importGedcom(BASE).doc;
    const theirs = importGedcom(BASE.replaceAll('I3', 'I9').replace('2 DATE 1980', '2 DATE 1980\n1 OCCU Bidan')).doc;
    const m = matchPeople(mine, theirs);
    expect(m.same).toEqual({});
    expect(m.suggested.map((s) => [s.id, s.candidates[0].id])).toEqual([['I1', 'I1'], ['I2', 'I2'], ['I9', 'I3']]);
    expect(mergeTrees(mine, theirs).doc.order).toHaveLength(6);
    const links = Object.fromEntries(m.suggested.map((s) => [s.id, { kind: 'same', id: s.candidates[0].id } as Link]));
    const r = mergeTrees(mine, theirs, { links, final: true });
    consistent(r.doc);
    expect(r.doc.order).toHaveLength(3);
    expect(r.doc.persons.I3.profession).toBe('Bidan');
    expect(r.doc.familyOrder).toHaveLength(1);
    // From now on the two copies recognise each other.
    expect(Object.keys(matchPeople(r.doc, theirs).same)).toHaveLength(3);
    expect(matchPeople(theirs, r.doc).suggested).toEqual([]);
  });

  it('leaves out people the user does not want, without loose ends', () => {
    const theirs = edit(base(), (d) => updatePerson(addSibling(d, 'I3').doc, 'I4', { givenName: 'Joko' }));
    const r = mergeTrees(base(), theirs, { links: { I4: { kind: 'skip' } }, final: true });
    consistent(r.doc);
    expect(r.doc.order).toHaveLength(3);
    expect(exportGedcom(r.doc)).toBe(BASE);
  });

  it('carries hidden GEDCOM tags and their sources over, under free numbers', () => {
    const mine = importGedcom(ged('0 @I1@ INDI\n1 NAME Budi /Santoso/\n1 _UID b\n1 RESI\n2 PLAC Kediri\n0 @S1@ SOUR\n1 TITL Lain\n')).doc;
    const theirs = importGedcom(BASE.replace('1 NAME Budi /Santoso/\n', '1 NAME Budi /Santoso/\n1 _UID b\n')).doc;
    const r = mergeTrees(mine, theirs, { final: true });
    const out = exportGedcom(r.doc);
    for (const text of ['PLAC Kediri', 'PLAC Malang', 'TITL Lain', 'TITL Buku keluarga', 'PLAC Surabaya', '2 SOUR @S1M1@', '0 @S1M1@ SOUR'])
      expect(out.split(text)).toHaveLength(2);
    const back = importGedcom(out).doc;
    expect(back.order).toHaveLength(3);
    const dewi = named(back, 'Dewi')[0];
    expect(parentsOf(back, dewi).map((id) => back.persons[id].givenName)).toEqual(['Budi', 'Siti']);
    // Pointers exist in both directions.
    for (const id of back.order) expect(out).toMatch(new RegExp(`(FAMS|FAMC) @F\\d+@`));
    expect(out.match(/1 FAMS/g)).toHaveLength(2);
    expect(out.match(/1 FAMC/g)).toHaveLength(1);
    // A tree that never saw GEDCOM receives the hidden tags as well.
    const app = ensureIds(createDefaultTree());
    expect(exportGedcom(mergeTrees(app, theirs, { final: true }).doc)).toContain('PLAC Malang');
  });

  it('brings photos under free ids; the one not chosen stays as an extra photo', () => {
    const withPhoto = (d: TreeDoc) => ({
      ...updatePerson(d, 'I1', { photoId: 'U1' }),
      media: { U1: { id: 'U1', fileName: 'p.jpg', mime: 'image/jpeg', sourcePath: '', available: true } },
    });
    const mine = edit(base(), withPhoto);
    const theirs = edit(base(), withPhoto);
    const r = mergeTrees(mine, theirs);
    expect(r.items).toMatchObject([{ what: 'photoId', kind: 'conflict' }]);
    expect(r.media).toEqual([{ from: 'U1', to: 'G1' }]);
    expect(r.doc.persons.I1.photoId).toBe('U1');
    expect(r.doc.gallery.I1).toEqual(['G1']);
    const swapped = mergeTrees(mine, theirs, { choices: { 'I1 photoId': 'theirs' } });
    expect(swapped.doc.persons.I1.photoId).toBe('G1');
    expect(swapped.doc.gallery.I1).toEqual(['U1']);
    expect(mergeTrees(mine, theirs, { sameMedia: new Map([['U1', 'U1']]) })).toMatchObject({ items: [], media: [] });
    expect(mergeTrees(base(), theirs)).toMatchObject({ items: [{ kind: 'fill' }], media: [{ from: 'U1', to: 'U1' }] });
  });

  it('keeps family card sources with the right people', () => {
    const source = (personId: string) => ({ k: { id: 'k', fileName: 'kk.pdf', anchorId: personId, importedAt: '', mediaId: 'Kk', claims: [{ personId, page: 1, row: 1, rowKey: 'r', fields: { nik: '1' } }] } });
    const theirs: TreeDoc = {
      ...edit(base(), (d) => updatePerson(addSibling(d, 'I3').doc, 'I4', { givenName: 'Joko' })),
      kkSources: source('I4'),
      media: { Kk: { id: 'Kk', fileName: 'kk.pdf', mime: 'application/pdf', sourcePath: '', available: true, document: true } },
    };
    const mine = edit(base(), (d) => addChild(d, 'I3', { kind: 'single' }).doc);
    const r = mergeTrees(mine, theirs);
    const [joko] = named(r.doc, 'Joko');
    expect(joko).not.toBe('I4');
    expect(r.doc.kkSources!.k).toMatchObject({ anchorId: joko, claims: [{ personId: joko }], mediaId: 'Kk' });
    expect(r.media).toEqual([{ from: 'Kk', to: 'Kk' }]);
    expect(mergeTrees(r.doc, theirs, { sameMedia: new Map([['Kk', 'Kk']]) }).doc.kkSources!.k.claims).toHaveLength(1);
  });

  it('brings a family card document that is only named here', () => {
    const card = (available: boolean): TreeDoc => ({
      ...base(),
      kkSources: { k: { id: 'k', fileName: 'kk.pdf', anchorId: 'I1', importedAt: '', mediaId: 'K1', claims: [{ personId: 'I1', page: 1, row: 1, rowKey: 'r', fields: { nik: '1' } }] } },
      media: { K1: { id: 'K1', fileName: 'kk.pdf', mime: 'application/pdf', sourcePath: '', available, document: true } },
    });
    const r = mergeTrees(card(false), card(true), { sameMedia: new Map([['K1', 'K1']]) });
    expect(r.media).toEqual([{ from: 'K1', to: 'K1' }]);
    expect(r.doc.media.K1.available).toBe(true);
    expect(r.doc.kkSources!.k.mediaId).toBe('K1');
    // Never the other way round: a document that is here stays.
    expect(mergeTrees(card(true), card(false), { sameMedia: new Map([['K1', 'K1']]) }).doc.media.K1.available).toBe(true);
  });

  it('takes the title, background and manual layout of the other tree only when asked', () => {
    const picture = { kind: 'image' as const, mediaId: 'B1', width: 10, height: 10, average: '#fff', fit: 'cover' as const, fade: 0, blur: 0, fixed: true };
    const grown = edit(base(), (d) => updatePerson(addSibling(d, 'I3').doc, 'I4', { givenName: 'Joko' }));
    const theirs = {
      ...grown, title: 'Judul baru', manual: { personDx: { I1: 40, I4: 15 }, familyDy: { F1: 20 } },
      settings: { ...grown.settings, background: picture },
      media: { B1: { id: 'B1', fileName: 'b.jpg', mime: 'image/jpeg', sourcePath: '', available: true, background: true } },
    } as TreeDoc;
    const other = edit(base(), (d) => addChild(d, 'I3', { kind: 'single' }).doc);
    const mine: TreeDoc = { ...other, manual: { personDx: { I2: 7 }, familyDy: {} }, media: { B1: { ...theirs.media.B1, background: undefined, fileName: 'foto.jpg' } } };
    const kept = mergeTrees(mine, theirs);
    expect(kept).toMatchObject({ otherLook: true, media: [] });
    expect(kept.doc).toMatchObject({ title: 'Keluarga', manual: mine.manual, settings: { background: mine.settings.background } });
    const taken = mergeTrees(mine, theirs, { look: true });
    const [joko] = named(taken.doc, 'Joko');
    expect(joko).not.toBe('I4');
    expect(taken.doc.title).toBe('Judul baru');
    expect(taken.doc.manual).toEqual({ personDx: { I1: 40, [joko]: 15 }, familyDy: { F1: 20 } });
    expect(taken.media).toEqual([{ from: 'B1', to: 'G1' }]);
    expect(taken.doc.settings.background).toMatchObject({ kind: 'image', mediaId: 'G1' });
    expect(taken.doc.media.G1).toMatchObject({ available: true, background: true });
    expect(mergeTrees(taken.doc, theirs, { sameMedia: new Map([['B1', 'G1']]) }).otherLook).toBe(false);
    expect(mergeTrees(base(), base()).otherLook).toBe(false);
  });

  it('loses nothing after random edits on both sides', () => {
    for (let seed = 1; seed <= 150; seed++) {
      let state = seed;
      const rnd = (n: number) => ((state = (state * 48271) % 2147483647) % n);
      const change = (start: TreeDoc, who: string) => {
        let d = start;
        for (let i = 0; i < 12; i++) {
          const id = d.order[rnd(d.order.length)];
          const op = rnd(6);
          try {
            d = edit(d, (x) =>
              op === 0 ? addSibling(x, id).doc
              : op === 1 ? addPartner(x, id).doc
              : op === 2 ? addChild(x, id, { kind: 'newPartner' }).doc
              : op === 3 ? deletePerson(x, id).doc
              : op === 4 ? updateFamily(x, x.familyOrder[rnd(x.familyOrder.length)], { marriageDate: `${1900 + rnd(90)}` })
              : updatePerson(x, id, { [['givenName', 'profession', 'birthPlace', 'facts'][rnd(4)]]: `${who}${i}` }));
          } catch { /* not allowed for this person */ }
        }
        return d;
      };
      const mine = change(base(), 'a');
      const theirs = change(base(), 'b');
      const r = mergeTrees(mine, theirs, { final: true });
      consistent(r.doc);
      const at = new Map(r.doc.order.flatMap((id) => [r.doc.persons[id].uid!, ...(r.doc.persons[id].aliases ?? [])].map((u) => [u, id] as const)));
      const offered = new Set(r.items.map((i) => i.key));
      for (const id of mine.order) expect(r.doc.persons[id].givenName).toBe(mine.persons[id].givenName);
      for (const id of theirs.order) {
        const p = theirs.persons[id];
        const merged = r.doc.persons[at.get(p.uid!)!];
        for (const f of ['givenName', 'profession', 'birthPlace', 'facts'] as const)
          if (p[f] && merged[f] !== p[f]) expect(offered.has(`${id} ${f}`)).toBe(true);
        const parents = parentsOf(r.doc, merged.id);
        for (const q of parentsOf(theirs, id)) {
          const here = at.get(theirs.persons[q].uid!)!;
          if (!parents.includes(here)) expect([...r.items.filter((i) => i.what === 'parents').flatMap((i) => i.about), ...r.impossible]).toContain(merged.id);
        }
        for (const q of partnersOf(theirs, id)) expect(partnersOf(r.doc, merged.id)).toContain(at.get(theirs.persons[q].uid!));
      }
      // The exported file says the same as the tree.
      const back = importGedcom(exportGedcom(r.doc)).doc;
      expect(back.order.length).toBe(r.doc.order.length);
      for (const id of r.doc.order) expect(parentsOf(back, id).sort()).toEqual(parentsOf(r.doc, id).sort());
      expect(mergeTrees(r.doc, theirs).added).toEqual([]);
    }
  });

  it('stays quick with thousands of people', () => {
    const people = Array.from({ length: 4000 }, (_, i) => `0 @I${i + 1}@ INDI\n1 NAME Orang${i % 300} /Desa/\n1 BIRT\n2 DATE ${1800 + (i % 200)}\n1 _UID p${i}\n`).join('');
    const fams = Array.from({ length: 1300 }, (_, i) => `0 @F${i + 1}@ FAM\n1 HUSB @I${i * 3 + 1}@\n1 WIFE @I${i * 3 + 2}@\n1 CHIL @I${i * 3 + 3}@\n`).join('');
    const mine = importGedcom(ged(people + fams)).doc;
    const theirs = importGedcom(ged((people + fams).replaceAll('_UID p', '_UID q'))).doc;
    const start = performance.now();
    matchPeople(mine, theirs);
    const r = mergeTrees(mine, theirs);
    expect(performance.now() - start).toBeLessThan(4000);
    expect(r.doc.order).toHaveLength(8000);
    consistent(r.doc);
  });
});

describe('GEDCOM after a merge', () => {
  /** Every FAMC/FAMS has its CHIL/HUSB/WIFE and the other way round, and no family is one person alone. */
  const linked = (text: string) => {
    const records = text.split(/\r?\n(?=0 )/);
    const links = (tags: string) => records.flatMap((r) => [...r.matchAll(new RegExp(`^1 (${tags}) @(.+)@`, 'gm'))].map((m) => {
      const own = /^0 @(.+?)@/.exec(r)![1];
      return m[1].startsWith('FAM') ? `${m[1] === 'FAMC' ? 'child' : 'partner'} ${own} ${m[2]}` : `${m[1] === 'CHIL' ? 'child' : 'partner'} ${m[2]} ${own}`;
    })).sort();
    expect(links('FAMC|FAMS')).toEqual(links('HUSB|WIFE|CHIL'));
    for (const r of records.filter((x) => / FAM\r?$/m.test(x.split('\n')[0]))) expect(r.match(/^1 (HUSB|WIFE|CHIL) /gm)!.length).toBeGreaterThan(1);
  };
  const two = ged(
    '0 @I1@ INDI\n1 NAME Ayah //\n1 SEX M\n1 FAMS @F1@\n0 @I2@ INDI\n1 NAME Anak //\n1 FAMC @F1@\n2 PEDI birth\n0 @I3@ INDI\n1 NAME Paman //\n1 SEX M\n1 FAMS @F2@\n' +
      '0 @I4@ INDI\n1 NAME Anak //\n1 FAMC @F2@\n0 @F1@ FAM\n1 HUSB @I1@\n1 CHIL @I2@\n0 @F2@ FAM\n1 HUSB @I3@\n1 CHIL @I4@\n',
  );
  it('has one set of parents for a merged duplicate', () => {
    const { doc } = mergeDuplicate(importGedcom(two).doc, 'I2', 'I4', { final: true });
    const out = exportGedcom(doc);
    linked(out);
    expect(out).toContain('1 FAMC @F1@\n2 PEDI birth');
    expect(out).not.toContain('F2');
  });
  it('has one set of parents after merging another file', () => {
    const mine = importGedcom(two.replace(/0 @I3@[^]*?(?=0 @F1@)/, '').replace(/0 @F2@[^]*?(?=0 TRLR)/, '')).doc;
    const theirs = importGedcom(two).doc;
    const { doc } = mergeTrees(mine, theirs, { links: { I1: { kind: 'new' }, I2: { kind: 'new' }, I3: { kind: 'new' }, I4: { kind: 'same', id: 'I2' } }, final: true });
    linked(exportGedcom(doc));
  });
  it('leaves out the notes of someone who was left out, but not shared ones', () => {
    const theirs = importGedcom(ged(
      '0 @I1@ INDI\n1 NAME Joko //\n1 NOTE @N1@\n1 SOUR @S7@\n0 @I2@ INDI\n1 NAME Rani //\n1 SOUR @S7@\n0 @N1@ NOTE Rahasia Joko\n1 SOUR @S8@\n0 @S7@ SOUR\n1 TITL Buku bersama\n0 @S8@ SOUR\n1 TITL Buku Joko\n0 @S9@ SOUR\n1 TITL Tanpa rujukan\n',
    )).doc;
    const { doc } = mergeTrees(base(), theirs, { links: { I1: { kind: 'skip' }, I2: { kind: 'new' } }, final: true });
    const out = exportGedcom(doc);
    expect(out).toContain('Buku bersama');
    expect(out).toContain('Tanpa rujukan');
    expect(out).not.toMatch(/Joko/);
  });
});

describe('duplicates inside one tree', () => {
  const twice = () => {
    // Dewi was entered twice: once as a child, once as someone's wife.
    let d = base();
    d = edit(d, (x) => addPartner(x, 'I3').doc);
    const text = BASE.replace('0 @S1@', '0 @I7@ INDI\n1 NAME Dewi /Santoso/\n1 SEX F\n1 BIRT\n2 DATE 12 APR 1980\n1 EVEN Haji\n1 FAMS @F5@\n0 @I8@ INDI\n1 NAME Hadi //\n1 SEX M\n1 FAMS @F5@\n0 @I9@ INDI\n1 NAME Ayu //\n1 FAMC @F5@\n0 @F5@ FAM\n1 HUSB @I8@\n1 WIFE @I7@\n1 CHIL @I9@\n1 NOTE Catatan nikah\n0 @S1@');
    return importGedcom(text).doc;
  };
  it('finds them, with the reasons, and respects "different people"', () => {
    const d = twice();
    expect(findDuplicates(d)).toEqual([{ a: 'I3', b: 'I7', reasons: ['name', 'birth'] }]);
    expect(findDuplicates({ ...d, distinct: [pairKey(d.persons.I3, d.persons.I7)] })).toEqual([]);
    expect(findDuplicates(base())).toEqual([]);
  });
  it('puts the same NIK first, whatever the names', () => {
    let d = twice();
    d = updatePerson(updatePerson(d, 'I2', { nik: '0000000000000001' }), 'I8', { nik: '0000000000000001' });
    expect(findDuplicates(d)[0]).toMatchObject({ a: 'I2', b: 'I8', reasons: ['nik'] });
    expect(sharedNiks(d)).toEqual([['I2', 'I8']]);
    // Different NIK: different people, even with the same name and birth.
    d = updatePerson(updatePerson(twice(), 'I3', { nik: '0000000000000001' }), 'I7', { nik: '0000000000000002' });
    expect(findDuplicates(d)).toEqual([]);
  });
  it('merges relations, values and hidden tags into the one that stays', () => {
    const d = twice();
    const r = mergeDuplicate(d, 'I3', 'I7', { final: true });
    consistent(r.doc);
    expect(r.items.map((i) => [i.what, i.kind])).toContainEqual(['birthDate', 'conflict']);
    expect(r.doc.persons.I7).toBeUndefined();
    expect(parentsOf(r.doc, 'I3')).toEqual(['I1', 'I2']);
    expect(partnersOf(r.doc, 'I3')).toEqual(['I8']);
    expect(childrenOf(r.doc, 'I3')).toEqual(['I9']);
    expect(r.doc.persons.I3.aliases).toEqual([d.persons.I7.uid]);
    const out = exportGedcom(r.doc);
    expect(out).toContain('1 EVEN Haji');
    expect(out).toContain('1 NOTE Catatan nikah');
    expect(out).not.toContain('@I7@');
    const back = importGedcom(out).doc;
    expect(partnersOf(back, 'I3')).toEqual(['I8']);
    // A copy made before the merge still recognises both records.
    expect(mergeTrees(r.doc, d)).toMatchObject({ added: [] });
  });
  it('merges a child that was entered twice under the same parents', () => {
    const d = edit(base(), (x) => updatePerson(addSibling(x, 'I3').doc, 'I4', { givenName: 'Dewi', surnameAtBirth: 'Santoso', gender: 'female' }));
    expect(findDuplicates(d)).toMatchObject([{ a: 'I3', b: 'I4', reasons: ['name', 'parents'] }]);
    const r = mergeDuplicate(d, 'I3', 'I4');
    expect(r.items).toEqual([]);
    expect(r.doc.families.F1.children).toEqual(['I3']);
  });
  it('joins two marriages with the same partner', () => {
    let d = base();
    d = edit(d, (x) => updatePerson(addPartner(x, 'I2').doc, 'I4', { givenName: 'Budi', surnameAtBirth: 'Santoso', birthDate: '1950' }));
    d = edit(d, (x) => updatePerson(addChild(x, 'I4', { kind: 'withPartner', partnerId: 'I2' }).doc, 'I5', { givenName: 'Edi' }));
    const r = mergeDuplicate(d, 'I1', 'I4');
    consistent(r.doc);
    expect(r.doc.familyOrder).toEqual(['F1']);
    expect(r.doc.families.F1.children).toEqual(['I3', 'I5']);
  });
});
