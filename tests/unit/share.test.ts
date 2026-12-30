import { describe, expect, it } from 'vitest';
import { importGedcom } from '../../src/gedcom/gedcom';
import {
  contribute, firstShared, ownerCopy, packShared, photoIds, publish, receive, renamePhotos, review, sync, unpackShared, waiting, type Bytes, type Remote, type SealedNik, type Scope,
} from '../../src/io/share';
import { invitationLink, readInvitation } from '../../src/io/invitation';
import { changesBetween } from '../../src/model/changes';
import { stampChanges } from '../../src/model/ids';
import { mergeTrees } from '../../src/model/merge';
import { addChild, addPartner, childrenOf, deletePerson, linkPartner, updateFamily, updatePerson } from '../../src/model/relations';
import type { TreeDoc } from '../../src/model/types';

const GED =
  '0 HEAD\n1 CHAR UTF-8\n' +
  '0 @I1@ INDI\n1 NAME Budi /Santoso/\n1 SEX M\n1 _NIK 0000000000000001\n1 FAMS @F1@\n' +
  '0 @I2@ INDI\n1 NAME Siti /Aminah/\n1 SEX F\n1 FAMS @F1@\n1 FAMC @F2@\n' +
  '0 @I3@ INDI\n1 NAME Dewi /Santoso/\n1 SEX F\n1 FAMC @F1@\n' +
  '0 @I4@ INDI\n1 NAME Joko /Santoso/\n1 SEX M\n1 FAMC @F1@\n' +
  '0 @I5@ INDI\n1 NAME Pak /Rahasia/\n1 SEX M\n1 FAMS @F2@\n' +
  '0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 CHIL @I3@\n1 CHIL @I4@\n0 @F2@ FAM\n1 HUSB @I5@\n1 CHIL @I2@\n0 TRLR\n';
const tree = () => importGedcom(GED, 'Keluarga').doc;
let clock = Date.now();
const edit = (doc: TreeDoc, fn: (d: TreeDoc) => TreeDoc) => stampChanges(doc, fn(doc), ++clock);
const named = (doc: TreeDoc, name: string) => doc.order.find((id) => doc.persons[id].givenName === name)!;
const child = (doc: TreeDoc, of: string, name: string) =>
  edit(doc, (d) => {
    const r = addChild(d, named(d, of), { kind: 'single' });
    return updatePerson(r.doc, r.select!, { givenName: name });
  });
const photo = (n: number) => new Uint8Array(500).fill(n);

/** Behaves like Google Drive did in the test with two real accounts: the last upload wins, all of them are kept. */
class Drive implements Remote {
  files: { id: string; bytes: Uint8Array }[] = [];
  private n = 0;
  constructor(private slow = 0) {}
  private wait = () => (this.slow ? new Promise((r) => setTimeout(r, Math.random() * this.slow)) : Promise.resolve());
  revisions = async () => (await this.wait(), this.files.map((f) => f.id));
  read = async (id: string) => (await this.wait(), this.files.find((f) => f.id === id)!.bytes);
  write = async (bytes: Uint8Array) => {
    await this.wait();
    const id = `r${++this.n}`;
    this.files.push({ id, bytes });
    await this.wait();
    return id;
  };
  head = () => unpackShared(this.files.at(-1)!.bytes);
}

class Owner {
  constructor(public doc: TreeDoc, private drive: Drive, public scope: Scope = {}, public media: Bytes = new Map()) {}
  copy = (keep?: string[]) => ownerCopy(this.doc, this.media, { id: 'a'.repeat(32), scope: this.scope, keep });
  async start() {
    await this.drive.write(packShared(firstShared(await this.copy(), 'Ibu', 'key')));
  }
  reviewed?: { doc: TreeDoc; settled: string[] };
  async review(open: (x: SealedNik) => Promise<string | null> = async (x) => x.box) {
    const { shared } = await sync(this.drive, async (s) => s);
    const r = await review(shared, await this.copy(shared.doc.order.map((id) => shared.doc.persons[id].uid!)), open);
    return { ...r, merge: (choices = {}, links = {}) => {
      this.doc = stampChanges(this.doc, mergeTrees(this.doc, r.doc, { final: true, choices, links, review: true }).doc, ++clock);
      this.reviewed = r.reviewed;
    } };
  }
  publish = async () => {
    const out = await sync(this.drive, async (s) => publish(s, await this.copy(s.doc.order.map((id) => s.doc.persons[id].uid!)), { owner: 'Ibu', key: 'key' }, this.reviewed));
    this.reviewed = undefined;
    return out;
  };
}
class Helper {
  doc!: TreeDoc;
  base!: TreeDoc;
  media: Bytes = new Map();
  niks: SealedNik[] = [];
  constructor(public name: string, private drive: Drive) {}
  async join() {
    this.doc = this.base = (await sync(this.drive, async (s) => s)).shared.doc;
    return this;
  }
  async send() {
    const ids = await photoIds(this.doc, this.media);
    const mine = { doc: renamePhotos(this.doc, ids), media: new Map([...ids].map(([from, to]) => [to, this.media.get(from)!])) };
    const out = await sync(this.drive, async (s) => contribute(s, this.base, mine, this.name, this.niks));
    this.doc = receive(this.doc, this.base, out.shared, ids);
    this.base = out.shared.doc;
    return out;
  }
}
const setup = async (scope?: Scope, doc = tree(), slow = 0) => {
  const drive = new Drive(slow);
  const owner = new Owner(doc, drive, scope);
  await owner.start();
  return { drive, owner, ani: await new Helper('Ani', drive).join(), bayu: await new Helper('Bayu', drive).join() };
};
const text = (d: Drive) => JSON.stringify(d.files.map((f) => { const s = unpackShared(f.bytes); return [s.doc, s.base, s.info]; }));

/** Somebody who may write to the file puts something in it that the app would never write. */
const craft = async (drive: Drive, change: (s: any) => void) => {
  const s = structuredClone(drive.head()) as any;
  s.info.parent = drive.files.at(-1)!.id;
  delete s.info.byOwner;
  change(s);
  await drive.write(packShared(s));
};
const craftOnto = async (drive: Drive, parent: string, change: (s: any) => void) => {
  const s = structuredClone(unpackShared(drive.files.find((f) => f.id === parent)!.bytes)) as any;
  change(s);
  await drive.write(packShared(s));
};
const jpg = (id: string) => ({ id, fileName: 'a.jpg', mime: 'image/jpeg', sourcePath: '', available: true });

describe('what others write to the file', () => {
  it('only brings values of the right kind, whatever the file says', async () => {
    const { drive, ani, owner } = await setup();
    await craft(drive, (s) => {
      Object.assign(s.doc.persons.I3, { birthDate: 5, profession: { a: 1 }, gender: 'x', deceased: 'yes', facts: null, updatedAt: 'now', aliases: [3, 'a b'], extra: 1, nik: '1' });
      s.doc.persons.I4.photoId = 'constructor';
      s.doc.settings = { background: null, fontSize: 7, dateFormat: 'x', descendantGenerations: 'all' };
      s.doc.title = 9;
      s.doc.gallery = { I3: ['M1', 'nothing', 4], constructor: 'x' };
      s.doc.media = { '../x': jpg('x'), M1: { mime: 'image/svg+xml', document: true, sourcePath: 'C:/x' } };
      s.info.by = { a: null };
    });
    const { doc } = drive.head();
    expect(doc.persons.I3).toMatchObject({ birthDate: '', profession: '', gender: 'other', deceased: false, facts: '' });
    expect(Object.keys(doc.persons.I3)).not.toEqual(expect.arrayContaining(['extra']));
    expect(doc.persons.I3).not.toHaveProperty('nik');
    expect(doc.persons.I3).not.toHaveProperty('aliases');
    expect(doc.persons.I4.photoId).toBe('');
    expect(doc.settings).toMatchObject({ background: { kind: 'grid' }, fontSize: 'normal', dateFormat: 'MM/DD/YYYY', descendantGenerations: 3 });
    expect([doc.title, doc.gallery]).toEqual(['', { I3: ['M1'] }]);
    expect(doc.media).toEqual({ M1: { ...jpg('M1'), fileName: 'M1.jpg', available: false } });
    await ani.send();
    expect(ani.doc.persons.I3.birthDate).toBe('');
    await expect(owner.review()).resolves.toBeTruthy();
  });

  it('skips a file whose tree does not hang together', async () => {
    const { drive, ani } = await setup();
    const good = drive.files.at(-1)!.id;
    for (const change of [
      (s: any) => (s.doc.order = ['I1', 'I1', 'I2', 'I3', 'I4']),
      (s: any) => (s.doc.families.F1.partners = ['I1', 'I9']),
      (s: any) => (s.doc.families.F1.children = ['I1']),
      (s: any) => ((s.doc.persons.I99999999999999999999 = { ...s.doc.persons.I3, id: 'I99999999999999999999', uid: 'z' }), s.doc.order.push('I99999999999999999999')),
    ]) await craftOnto(drive, good, change);
    expect((await ani.join()).doc.order).toEqual(['I1', 'I2', 'I3', 'I4', 'I5']);
  });

  it('can be read when a GEDCOM file had three partners in one family', async () => {
    const doc = tree();
    doc.families.F1 = { ...doc.families.F1, partners: ['I1', 'I2', 'I5'] };
    const { ani } = await setup(undefined, doc);
    expect(ani.doc.families.F1.partners).toEqual(['I1', 'I2']);
  });

  it('is not overwritten when a newer app wrote it', async () => {
    const { drive, ani } = await setup();
    ani.doc = edit(ani.doc, (d) => updatePerson(d, named(d, 'Dewi'), { profession: 'Bidan' }));
    await craft(drive, (s) => (s.info.v = 2));
    const files = drive.files.length;
    await expect(ani.send()).rejects.toThrow('newer version');
    expect(drive.files).toHaveLength(files);
  });

  it('cannot change who a record is through an answer', async () => {
    const { owner, drive } = await setup();
    const uid = owner.doc.persons.I3.uid;
    await craft(drive, (s) => {
      s.info.others = [['id', 'I1'], ['aliases', 'abc'], ['nik', '1'], ['birthDate', 5], ['photoId', 'none'], ['profession', 'Guru']].map(([f, value], i) => ({ id: `z${i}`, key: `${uid} ${f}`, value, n: 'x', at: 1 }));
    });
    const { doc } = await owner.review();
    expect(doc.persons.I3).toEqual({ ...owner.doc.persons.I3, profession: 'Guru', updatedAt: doc.persons.I3.updatedAt });
  });

  it('gets the key and name of the owner back when the owner publishes', async () => {
    const { owner, drive } = await setup();
    await craft(drive, (s) => Object.assign(s.info, { key: 'evil', owner: 'Somebody' }));
    await owner.publish();
    expect(drive.head().info).toMatchObject({ key: 'key', owner: 'Ibu' });
    await craft(drive, (s) => (s.info.owner = 'Somebody'));
    await owner.publish();
    expect(drive.head().info.owner).toBe('Ibu');
  });
});

describe('the shared copy', () => {
  it('asks about every extra photo, and keeps out what is turned down', async () => {
    const { owner, ani, drive } = await setup();
    ani.media.set('U1', photo(1)).set('U2', photo(2)).set('U3', photo(3));
    ani.doc = edit(ani.doc, (d) => ({ ...updatePerson(d, 'I4', { photoId: 'U3' }), gallery: { I3: ['U1', 'U2'] }, media: { U1: jpg('U1'), U2: jpg('U2'), U3: jpg('U3') } }));
    owner.doc = edit(owner.doc, (d) => ({ ...updatePerson(d, 'I4', { photoId: 'P9' }), media: { P9: jpg('P9') } }));
    await ani.send();
    const r = await owner.review();
    const { items } = mergeTrees(owner.doc, r.doc, { review: true });
    expect(items.map((i) => i.what).sort()).toEqual(['gallery', 'gallery', 'photoId']);
    const [first, second] = items.filter((i) => i.what === 'gallery');
    r.merge({ [first.key]: 'mine' });
    expect(owner.doc.gallery).toEqual({ I3: [second.theirs] });
    expect(owner.doc.persons.I4.photoId).toBe('P9');
    await owner.publish();
    expect(drive.head().doc.gallery.I3 ?? []).not.toContain(first.theirs);
    // Between two copies of one's own, all photos still come along.
    expect(mergeTrees(tree(), r.doc).doc.gallery.I3).toHaveLength(2);
  });

  it('keeps every answer about a new person for the owner', async () => {
    const { owner, ani, bayu } = await setup();
    ani.doc = child(ani.doc, 'Dewi', 'Rara');
    await ani.send();
    await bayu.send();
    for (const [h, birthDate] of [[ani, '2001'], [bayu, '2002']] as const) h.doc = edit(h.doc, (d) => updatePerson(d, named(d, 'Rara'), { birthDate }));
    await ani.send();
    await bayu.send();
    const r = await owner.review();
    const rara = r.doc.persons[named(r.doc, 'Rara')];
    expect([rara.birthDate, ...r.others.filter((o) => o.key === `${rara.uid} birthDate`).map((o) => o.value)].sort()).toEqual(['2001', '2002']);
    expect(mergeTrees(owner.doc, r.doc, { review: true }).persons.get(rara.id)).toBeTruthy();
  });

  it('keeps NIK in the file that could not be read', async () => {
    const { owner, ani, drive } = await setup();
    ani.niks = ['n1', 'n2'].map((id, i) => ({ id, uid: owner.doc.persons[`I${i + 3}`].uid!, box: 'x', n: 'Ani', at: 1 }));
    await ani.send();
    const r = await owner.review(async (x) => (x.id === 'n1' ? '0000000000000003' : null));
    expect(r.unreadable).toEqual(['n2']);
    r.merge();
    await owner.publish();
    expect(drive.head().info.niks.map((x) => x.id)).toEqual(['n2']);
  });

  it('counts whatever the review would show, also a family of people who were there already', async () => {
    const { drive, owner, ani } = await setup();
    ani.doc = edit(ani.doc, (d) => linkPartner(d, named(d, 'Budi'), named(d, 'Pak')).doc);
    const made = Object.values(ani.doc.families).find((f) => f.partners.length === 2 && f.partners.includes(named(ani.doc, 'Pak')))!;
    ani.doc = edit(ani.doc, (d) => updateFamily(d, made.id, { marriageDate: '2001' }));
    await ani.send();
    expect(waiting(drive.head())).toEqual({ count: 1, names: ['Ani'] });
    const { doc } = await owner.review();
    const { items } = mergeTrees(owner.doc, doc, { review: true });
    expect(items.map((x) => x.what)).toEqual(['partners', 'marriageDate']);
    const without = mergeTrees(owner.doc, doc, { review: true, choices: { [items[1].key]: 'mine' } }).doc;
    expect(Object.values(without.families).some((f) => f.marriageDate)).toBe(false);
    // A new person with a family of their own is still one thing.
    ani.doc = edit(ani.doc, (d) => addPartner(d, named(d, 'Joko')).doc);
    await ani.send();
    expect(waiting(drive.head()).count).toBe(2);
  });
  it('holds no NIK, KK, GEDCOM source or looks', async () => {
    const doc = tree();
    const { drive } = await setup({}, {
      ...doc, distinct: ['a|b'], manual: { personDx: { I1: 4 }, familyDy: {} }, media: { K1: { id: 'K1', fileName: 'kk-ayah.jpg', mime: 'image/jpeg', sourcePath: '', available: true, document: true } },
      kkSources: { k: { id: 'k', fileName: 'kk-ayah.jpg', anchorId: 'I1', importedAt: '', mediaId: 'K1', claims: [{ personId: 'I1', page: 1, row: 1, fields: { nik: '0000000000000001' } }] } },
    });
    expect(text(drive)).not.toMatch(/0000000000000001|kk-ayah|_NIK|a\|b/);
    expect(drive.head().doc).toMatchObject({ manual: { personDx: {} }, kkSources: {} });
    expect(drive.head().doc.gedcomSource).toBeUndefined();
  });
  it('can be one branch, and shows nobody outside it', async () => {
    const root = tree().persons.I1.uid;
    const { drive, owner, ani } = await setup({ root });
    expect(text(drive)).not.toContain('Rahasia');
    // Somebody a relative adds outside the branch stays, once the owner has accepted them.
    ani.doc = edit(ani.doc, (d) => {
      const r = addChild(d, named(d, 'Siti'), { kind: 'single' });
      return updatePerson(r.doc, r.select!, { givenName: 'Anak tiri' });
    });
    await ani.send();
    (await owner.review()).merge();
    expect(childrenOf(owner.doc, 'I2').map((id) => owner.doc.persons[id].givenName)).toContain('Anak tiri');
    await owner.publish();
    expect(named(drive.head().doc, 'Anak tiri')).toBeDefined();
    expect(text(drive)).not.toContain('Rahasia');
    expect(waiting(drive.head()).count).toBe(0);
  });
  it('survives other content in its place', async () => {
    const { drive, ani, owner } = await setup();
    ani.doc = edit(ani.doc, (d) => updatePerson(d, 'I1', { profession: 'Guru' }));
    await ani.send();
    await drive.write(new TextEncoder().encode('bukan zip'));
    ani.doc = edit(ani.doc, (d) => updatePerson(d, 'I2', { profession: 'Bidan' }));
    await ani.send();
    expect(drive.head().doc.persons).toMatchObject({ I1: { profession: 'Guru' }, I2: { profession: 'Bidan' } });
    // Only the owner's connection failing is a reason to stop.
    const offline = Object.assign(new Error('offline'), { fault: 'offline' });
    await expect(sync({ ...drive, revisions: drive.revisions, write: drive.write, read: () => Promise.reject(offline) }, async (s) => s)).rejects.toBe(offline);
    expect((await owner.review()).doc.persons.I1.profession).toBe('Guru');
  });
  it('refuses a tree that does not hang together', async () => {
    const { drive } = await setup();
    const s = drive.head();
    expect(() => unpackShared(packShared({ ...s, doc: { ...s.doc, families: { ...s.doc.families, F1: { id: 'F1', partners: ['I99'], children: [] } } } }))).toThrow();
  });
});

describe('the invitation link', () => {
  it('goes there and back, and refuses anything else', () => {
    const invitation = { file: '1AbC_dEf-GhIjKlMnOp', fingerprint: 'abcdefghijklmnopqrst-_' };
    expect(readInvitation(` ${invitationLink(invitation, 'https://contoh.example/')}\n`)).toEqual(invitation);
    for (const bad of ['', 'https://contoh.example/', '#bersama=abc', `${invitationLink(invitation, '')}x`, '#bersama=../../x.abcdefghijklmnopqrst-_']) expect(readInvitation(bad)).toBeNull();
  });
});

describe('relatives', () => {
  it('see each other work, and keep their own NIK and looks', async () => {
    const { ani, bayu } = await setup();
    ani.doc = child(edit(ani.doc, (d) => updatePerson(d, 'I3', { nik: '0000000000000009' })), 'Dewi', 'Rara');
    ani.doc = { ...ani.doc, settings: { ...ani.doc.settings, theme: 'dark' } };
    bayu.doc = child(bayu.doc, 'Joko', 'Seno');
    await ani.send();
    await bayu.send();
    expect(named(bayu.doc, 'Rara')).toBeDefined();
    await ani.send();
    expect(named(ani.doc, 'Seno')).toBeDefined();
    expect(ani.doc.persons.I3.nik).toBe('0000000000000009');
    expect(ani.doc.settings.theme).toBe('dark');
    expect(changesBetween(ani.base, ani.doc)).toEqual([]);
  });
  it('send nothing when there is nothing new', async () => {
    const { drive, ani } = await setup();
    expect((await ani.send()).wrote).toBe(false);
    expect(drive.files).toHaveLength(1);
  });
  it('share photos without mixing them up', async () => {
    const { ani, bayu, drive } = await setup();
    for (const [who, id, n] of [[ani, 'I3', 1], [bayu, 'I4', 2]] as const) {
      who.media.set('U1', photo(n));
      who.doc = edit(who.doc, (d) => ({ ...updatePerson(d, id, { photoId: 'U1' }), media: { U1: { id: 'U1', fileName: 'IMG_1.jpg', mime: 'image/jpeg', sourcePath: '', available: true } } }));
    }
    await Promise.all([ani.send(), bayu.send()]);
    const { doc, media } = (await sync(drive, async (s) => s)).shared;
    expect(media.get(doc.persons.I3.photoId)).toEqual(photo(1));
    expect(media.get(doc.persons.I4.photoId)).toEqual(photo(2));
    expect(ani.doc.persons.I3.photoId).toBe(doc.persons.I3.photoId);
  });

  it('never lose anything, however they get in each other’s way', async () => {
    await Promise.all(Array.from({ length: 12 }, async (_, round) => {
      const { drive, owner } = await setup({}, tree(), 6);
      const people = await Promise.all(['Ani', 'Bayu', 'Citra', 'Dodi', 'Eka'].map((n) => new Helper(n, drive).join()));
      const added: string[] = [];
      await Promise.all(people.map(async (p, i) => {
        for (let k = 0; k < 3; k++) {
          const name = `${p.name}${k}`;
          added.push(name);
          p.doc = child(p.doc, ['Dewi', 'Joko'][(i + k) % 2], name);
          p.doc = edit(p.doc, (d) => updatePerson(d, 'I1', { facts: `${d.persons.I1.facts}${name} ` }));
          await p.send();
        }
      }));
      owner.doc = edit(owner.doc, (d) => updatePerson(d, 'I2', { profession: 'Penjahit' }));
      await Promise.all([owner.publish(), people[0].send()]);
      const { shared } = await sync(drive, async (s) => s);
      for (const name of added) expect(named(shared.doc, name), `round ${round}: ${name}`).toBeDefined();
      expect(shared.doc.persons.I2.profession).toBe('Penjahit');
      // Every version of the note is still there for the owner, although only one can be in the copy.
      const notes = [shared.doc.persons.I1.facts, ...shared.info.others.map((o) => String(o.value))].join('|');
      for (const p of people) expect(notes, `round ${round}: note of ${p.name}`).toContain(`${p.name}2`);
      // Nothing left to repair.
      const size = drive.files.length;
      expect((await sync(drive, async (s) => s)).wrote).toBe(false);
      expect(drive.files).toHaveLength(size);
    }));
  }, 60_000);
});

describe('the owner', () => {
  it('sees who filled in what, and both answers when two relatives differ', async () => {
    const { owner, ani, bayu, drive } = await setup();
    const uid = owner.doc.persons.I3.uid;
    ani.doc = edit(ani.doc, (d) => updatePerson(d, 'I3', { birthDate: '1980' }));
    bayu.doc = edit(bayu.doc, (d) => updatePerson(d, 'I3', { birthDate: '1981' }));
    await ani.send();
    await bayu.send();
    const r = await owner.review();
    expect(r.doc.persons.I3.birthDate).toBe('1981');
    expect(r.by[`${uid} birthDate`].n).toBe('Bayu');
    expect(waiting(drive.head())).toEqual({ count: 2, names: ['Bayu', 'Ani'] });
    expect(r.others).toMatchObject([{ key: `${uid} birthDate`, value: '1980', n: 'Ani' }]);
    expect(JSON.stringify(r)).not.toContain('@');
  });
  it('still gets an answer that another relative replaced or cleared', async () => {
    const { owner, ani, bayu } = await setup();
    ani.doc = edit(ani.doc, (d) => updatePerson(d, 'I3', { birthDate: '1980', profession: 'Bidan' }));
    await ani.send();
    await bayu.send();
    bayu.doc = edit(bayu.doc, (d) => updatePerson(d, 'I3', { birthDate: '1981', profession: '' }));
    await bayu.send();
    const r = await owner.review();
    expect(r.others).toMatchObject([{ value: '1980', n: 'Ani' }]);
    expect(r.doc.persons.I3.profession).toBe('Bidan');
    expect(r.by[`${owner.doc.persons.I3.uid} profession`].n).toBe('Ani');
  });
  it('does not see own changes as proposals', async () => {
    const { owner, ani } = await setup();
    ani.doc = edit(ani.doc, (d) => updatePerson(d, 'I3', { profession: 'Bidan' }));
    await ani.send();
    owner.doc = edit(owner.doc, (d) => updatePerson(d, 'I4', { profession: 'Petani', birthDate: '1985' }));
    owner.doc = edit(owner.doc, (d) => deletePerson(d, 'I5').doc);
    const r = await owner.review();
    const { items, added } = mergeTrees(owner.doc, r.doc);
    expect(items.map((i) => [i.what, i.theirs])).toEqual([['profession', 'Bidan']]);
    expect(added).toEqual([]);
  });
  it('takes back what was turned down, and keeps what came in after the review', async () => {
    const { owner, ani, bayu, drive } = await setup();
    ani.doc = child(edit(ani.doc, (d) => updatePerson(d, 'I3', { profession: 'Bidan', birthPlace: 'Malang' })), 'Dewi', 'Rara');
    await ani.send();
    const r = await owner.review();
    const rara = named(r.doc, 'Rara');
    r.merge({ 'I3 birthPlace': 'mine' }, { [rara]: { kind: 'skip' } });
    bayu.doc = edit(bayu.doc, (d) => updatePerson(d, 'I4', { profession: 'Petani' }));
    await bayu.send();
    await owner.publish();
    const now = drive.head();
    expect(now.doc.persons.I3).toMatchObject({ profession: 'Bidan', birthPlace: '' });
    expect(named(now.doc, 'Rara')).toBeUndefined();
    expect(now.doc.persons.I4.profession).toBe('Petani');
    expect((await owner.review()).by).toMatchObject({ [`${owner.doc.persons.I4.uid} profession`]: { n: 'Bayu' } });
    expect(mergeTrees(owner.doc, (await owner.review()).doc).items.map((i) => i.what)).toEqual(['profession']);
    // Ani's own tree follows.
    await ani.send();
    expect(named(ani.doc, 'Rara')).toBeUndefined();
    expect(ani.doc.persons.I3.birthPlace).toBe('');
  });
  it('can publish without a review, and loses no proposal by it', async () => {
    const { owner, ani, drive } = await setup();
    ani.doc = edit(child(ani.doc, 'Dewi', 'Rara'), (d) => updatePerson(d, 'I4', { profession: 'Petani' }));
    await ani.send();
    owner.doc = edit(owner.doc, (d) => updatePerson(d, 'I4', { profession: 'Guru' }));
    await owner.publish();
    expect(drive.head().doc.persons.I4.profession).toBe('Guru');
    const r = await owner.review();
    expect(named(r.doc, 'Rara')).toBeDefined();
    expect(r.doc.persons.I4.profession).toBe('Petani');
    expect(r.by[`${owner.doc.persons.I4.uid} profession`].n).toBe('Ani');
  });
  it('is told about deletions, and loses nobody by them', async () => {
    const { owner, ani } = await setup();
    ani.doc = edit(ani.doc, (d) => deletePerson(d, 'I4').doc);
    await ani.send();
    const r = await owner.review();
    expect(r.removed).toMatchObject([{ kind: 'person', uid: owner.doc.persons.I4.uid, credit: { n: 'Ani' } }]);
    r.merge();
    expect(owner.doc.persons.I4).toBeDefined();
    await owner.publish();
    await ani.send();
    expect(named(ani.doc, 'Joko')).toBeDefined();
  });
  it('gets a NIK once', async () => {
    const { owner, ani, drive } = await setup();
    const uid = owner.doc.persons.I3.uid!;
    ani.niks = [{ id: 'n1', uid, box: '0000000000000003', n: 'Ani', at: 5 }];
    expect((await ani.send()).wrote).toBe(true);
    expect((await ani.send()).wrote).toBe(false);
    const r = await owner.review();
    expect(r.doc.persons.I3.nik).toBe('0000000000000003');
    expect(r.by[`${uid} nik`].n).toBe('Ani');
    r.merge();
    expect(owner.doc.persons.I3.nik).toBe('0000000000000003');
    await owner.publish();
    expect(waiting(drive.head()).count).toBe(0);
    expect((await ani.send()).wrote).toBe(false);
  });
  it('keeps every new partner that relatives add', async () => {
    const { owner, ani, bayu } = await setup();
    for (const [who, name] of [[ani, 'Agus'], [bayu, 'Bagas']] as const) who.doc = edit(who.doc, (d) => {
      const r = addPartner(d, 'I3');
      return updatePerson(r.doc, r.select!, { givenName: name });
    });
    await Promise.all([ani.send(), bayu.send()]);
    (await owner.review()).merge();
    expect([named(owner.doc, 'Agus'), named(owner.doc, 'Bagas')].every(Boolean)).toBe(true);
  });
});
