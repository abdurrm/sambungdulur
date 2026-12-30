import { expect, test, type Browser, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import fs from 'node:fs';
import { FakeDrive, type Account } from './fakeDrive';

const OWNER: Account = { email: 'pemilik@example.com', name: 'Ibu Contoh' };
const ANI: Account = { email: 'ani@example.com', name: 'Ani Contoh' };
const BAYU: Account = { email: 'bayu@example.com', name: 'Bayu Contoh' };
const OWNER_NIK = '0000000000000001';
const ANI_NIK = '0000000000000002';
const FAMILY =
  '0 HEAD\n1 CHAR UTF-8\n' +
  `0 @I1@ INDI\n1 NAME Budi /Contoh/\n1 SEX M\n1 _NIK ${OWNER_NIK}\n1 FAMS @F1@\n` +
  '0 @I2@ INDI\n1 NAME Dewi /Contoh/\n1 SEX F\n1 FAMC @F1@\n0 @I3@ INDI\n1 NAME Tamu /Lain/\n1 SEX M\n1 BIRT\n2 DATE 1 JAN 1950\n0 @F1@ FAM\n1 HUSB @I1@\n1 CHIL @I2@\n0 TRLR\n';
const card = (page: Page, name: string) => page.locator('g.person', { hasText: name });

async function open(browser: Browser, drive: FakeDrive, who: Account, url = '/', opts: Parameters<Browser['newContext']>[0] = {}) {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true, ...opts });
  await drive.attach(context, who);
  const page = await context.newPage();
  await page.addInitScript(() => {
    localStorage.setItem('sambungdulur.lang', 'en');
    localStorage.setItem('sambungdulur.onboarded', '1');
  });
  await page.goto(url);
  await expect(page.getByTestId('btn-open')).toBeVisible();
  return page;
}
async function select(page: Page, name: string) {
  await page.getByTestId('btn-search').click();
  await page.getByTestId('search-input').fill(name);
  await page.getByTestId('search-input').press('Enter');
  await expect(page.getByTestId('selected-name')).toContainText(name);
}
async function fill(page: Page, name: string, field: string, value: string) {
  await select(page, name);
  await page.getByTestId('edit-person').click();
  await page.getByTestId('tab-biography').click();
  await page.getByTestId(field).fill(value);
  await page.getByTestId('f-save').click();
  await expect(page.getByTestId('edit-form')).toHaveCount(0);
}
/** What the panel says about someone's work. */
async function profession(page: Page, name: string) {
  await select(page, name);
  await page.getByTestId('tab-biography').click();
  return page.locator('tr', { has: page.getByRole('rowheader', { name: 'Profession' }) });
}
async function ownerStarts(browser: Browser, drive: FakeDrive, invited: Account[], choose?: (page: Page) => Promise<void>) {
  const page = await open(browser, drive, OWNER);
  await page.getByTestId('btn-open').click();
  await page.getByTestId('open-file-input').setInputFiles({ name: 'keluarga.ged', mimeType: 'text/plain', buffer: Buffer.from(FAMILY) });
  await expect(page.getByTestId('open-report')).toBeVisible();
  await page.getByTestId('open-close').click();
  await page.getByTestId('btn-share').click();
  await choose?.(page);
  await page.getByTestId('drive-signin').click();
  await page.getByTestId('share-create').click();
  await expect(page.getByTestId('share-waiting')).toHaveText('Nothing new from relatives.');
  for (const { email, name } of invited) {
    await page.getByTestId('share-email').fill(email);
    await page.getByTestId('share-invite').click();
    await expect(page.getByTestId('share-people')).toContainText(email);
    expect(name).toBeTruthy();
  }
  const link = await page.getByTestId('share-link').inputValue();
  await page.getByTestId('share-close').click();
  return { page, link: link.replace(/^[^#]*/, '/') };
}
async function join(browser: Browser, drive: FakeDrive, who: Account, link: string, opts = {}) {
  const page = await open(browser, drive, who, link, opts);
  await page.getByTestId('drive-signin').click();
  await page.getByTestId('helper-pick').click();
  await page.getByRole('button', { name: 'Pilih file undangan' }).click();
  await expect(page.getByTestId('share-banner')).toContainText('Ibu Contoh');
  return page;
}
async function send(page: Page, result = 'Sent.') {
  await page.getByTestId('banner-send').click();
  await page.getByTestId('helper-go').click();
  await expect(page.getByTestId('helper-result')).toContainText(result);
  await page.getByTestId('helper-close').click();
  await expect(page.getByTestId('status-chip')).toContainText('sent');
}
const review = async (page: Page) => {
  await page.getByTestId('btn-share').click();
  await page.getByTestId('share-review').click();
  await expect(page.getByTestId('merge-dialog')).toBeVisible();
};
const download = async (page: Page, press: () => Promise<void>) => {
  await press();
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByTestId('save-download').click()]);
  return fs.readFileSync(await file.path());
};
const inside = (bytes: Buffer) => Object.entries(unzipSync(bytes)).filter(([n]) => n.endsWith('.json')).map(([, b]) => strFromU8(b)).join('\n');
const axe = async (page: Page) => expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()).violations).toEqual([]);

test('a relative fills in the shared copy and the owner reviews it', async ({ browser }) => {
  const drive = new FakeDrive([OWNER, ANI, BAYU]);
  const { page: owner, link } = await ownerStarts(browser, drive, [ANI]);
  expect(drive.invitations).toHaveLength(1);
  expect(drive.invitations[0].message).toContain(link.slice(1));
  const [shared] = drive.shared();
  expect(inside(shared.versions[0].bytes)).not.toContain(OWNER_NIK);

  const ani = await join(browser, drive, ANI, link);
  expect(ani.url()).not.toContain('bersama');
  // Its longer button still fits a common laptop.
  await ani.setViewportSize({ width: 1280, height: 800 });
  expect(await ani.evaluate(() => document.querySelector('.header')!.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await ani.setViewportSize({ width: 1400, height: 900 });
  await expect(card(ani, 'Dewi')).toBeVisible();
  await fill(ani, 'Dewi', 'f-profession', 'Bidan');
  await fill(ani, 'Dewi', 'f-nik', ANI_NIK);
  await expect(ani.getByTestId('status-chip')).toContainText('not sent');
  await ani.getByTestId('banner-send').click();
  await expect(ani.getByTestId('helper-nik')).toContainText('Ibu Contoh');
  await ani.getByTestId('helper-close').click();
  await send(ani);
  const now = inside(shared.versions.at(-1)!.bytes);
  expect(now).toContain('Bidan');
  expect(now).not.toMatch(new RegExp(`${ANI_NIK}|${OWNER_NIK}|@example.com`));

  await owner.getByTestId('btn-share').click();
  await expect(owner.getByTestId('share-waiting')).toContainText('Ani Contoh');
  await owner.getByTestId('share-review').click();
  const dialog = owner.getByTestId('merge-dialog');
  await dialog.getByTestId('merge-fills').locator('summary').click();
  await expect(dialog).toContainText('Ani Contoh');
  await expect(dialog).toContainText(ANI_NIK);
  await axe(owner);
  await dialog.getByTestId('merge-apply').click();
  await expect(owner.getByTestId('share-unpublished')).toBeVisible();
  await axe(owner);
  await owner.getByTestId('share-publish').click();
  await expect(owner.getByTestId('share-note')).toContainText('up to date');
  await expect(owner.getByTestId('share-waiting')).toHaveText('Nothing new from relatives.');
  await owner.getByTestId('share-close').click();
  // What was accepted is in the owner's own tree, also after a reload; so is the share itself.
  await owner.reload();
  await expect(await profession(owner, 'Dewi')).toContainText('Bidan');
  await owner.getByTestId('btn-share').click();
  await expect(owner.getByTestId('share-link')).toHaveValue(new RegExp(link.slice(2)));
});

test('two relatives who save at the same moment: nothing is lost and the owner chooses', async ({ browser }) => {
  const drive = new FakeDrive([OWNER, ANI, BAYU]);
  const { page: owner, link } = await ownerStarts(browser, drive, [ANI, BAYU]);
  const [ani, bayu] = await Promise.all([join(browser, drive, ANI, link), join(browser, drive, BAYU, link)]);
  await fill(ani, 'Dewi', 'f-profession', 'Bidan');
  await fill(ani, 'Budi', 'f-profession', 'Guru');
  await fill(bayu, 'Dewi', 'f-profession', 'Perawat');
  // Bayu's upload lands between Ani's check and Ani's upload.
  let bayuDone: Promise<void> | undefined;
  await drive.pause('upload', async () => {
    bayuDone = send(bayu);
    await bayuDone;
  });
  await send(ani);
  await bayuDone;

  await review(owner);
  const item = owner.getByTestId('merge-conflict').getByTestId('merge-item').filter({ hasText: 'Bidan' });
  await expect(item).toContainText('Perawat');
  await expect(item).toContainText('Ani Contoh');
  await expect(item).toContainText('Bayu Contoh');
  await item.locator('label', { hasText: 'Bidan' }).click();
  await owner.getByTestId('merge-apply').click();
  await owner.getByTestId('share-publish').click();
  await expect(owner.getByTestId('share-note')).toContainText('up to date');
  await expect(owner.getByTestId('share-waiting')).toHaveText('Nothing new from relatives.');
  await send(bayu, 'Everything had been sent');
  await expect(await profession(bayu, 'Dewi')).toContainText('Bidan');
  await expect(card(bayu, 'Budi')).toBeVisible();
});

test('the owner turns something down, and undo takes a whole review back', async ({ browser }) => {
  const drive = new FakeDrive([OWNER, ANI, BAYU]);
  const { page: owner, link } = await ownerStarts(browser, drive, [ANI]);
  const ani = await join(browser, drive, ANI, link);
  await fill(ani, 'Dewi', 'f-profession', 'Bidan');
  await send(ani);
  const accept = async (choice: 'mine' | 'theirs') => {
    await owner.getByTestId('share-review').click();
    await owner.getByTestId('merge-fills').locator('summary').click();
    await owner.getByTestId(`merge-${choice}`).check();
    await owner.getByTestId('merge-apply').click();
    await expect(owner.getByTestId('share-unpublished')).toBeVisible();
  };
  await owner.getByTestId('btn-share').click();
  await accept('theirs');
  await owner.getByTestId('share-close').click();
  await owner.keyboard.press('Control+z');
  // Undone: nothing was reviewed, so nothing may be taken back from the shared copy.
  await owner.getByTestId('btn-share').click();
  await expect(owner.getByTestId('share-waiting')).toContainText('Ani Contoh');
  await expect(owner.getByTestId('share-unpublished')).toHaveCount(0);
  await owner.getByTestId('share-publish').click();
  await expect(owner.getByTestId('share-note')).toContainText('up to date');
  await expect(owner.getByTestId('share-waiting')).toContainText('Ani Contoh');
  await accept('mine');
  await owner.getByTestId('share-publish').click();
  await expect(owner.getByTestId('share-waiting')).toHaveText('Nothing new from relatives.');
  await send(ani, 'Everything had been sent');
  await expect(await profession(ani, 'Dewi')).not.toContainText('Bidan');
});

test('one branch only; everyone with the link; removing access; stopping', async ({ browser }) => {
  const drive = new FakeDrive([OWNER, ANI, BAYU]);
  const { page: owner, link } = await ownerStarts(browser, drive, [], async (page) => {
    await page.getByTestId('share-branch').check();
    await page.getByTestId('share-root').selectOption({ label: 'Budi Contoh' });
    await expect(page.getByTestId('share-count')).toContainText('2 people');
    await axe(page);
  });
  const [shared] = drive.shared();
  expect(inside(shared.versions[0].bytes)).not.toContain('Tamu');

  // Not invited: Google's window does not have the file.
  const bayu = await open(browser, drive, BAYU, link);
  await bayu.getByTestId('drive-signin').click();
  await bayu.getByTestId('helper-pick').click();
  await bayu.getByRole('button', { name: 'Tutup' }).click();
  await expect(bayu.getByTestId('helper-none')).toContainText(BAYU.email);
  await axe(bayu);

  await owner.getByTestId('btn-share').click();
  await owner.getByTestId('share-anyone').click();
  await expect(owner.getByTestId('share-anyone-warning')).toBeVisible();
  await bayu.getByTestId('helper-pick').click();
  await bayu.getByRole('button', { name: 'Pilih file undangan' }).click();
  await expect(bayu.getByTestId('share-banner')).toBeVisible();
  await fill(bayu, 'Dewi', 'f-profession', 'Bidan');
  await owner.getByTestId('share-anyone').click();
  await expect(owner.getByTestId('share-anyone-warning')).toHaveCount(0);
  await bayu.getByTestId('banner-send').click();
  await bayu.getByTestId('helper-go').click();
  await expect(bayu.getByTestId('helper-none')).toContainText('cannot open the shared copy');
  await expect(bayu.getByTestId('helper-pick')).toBeVisible();
  await bayu.getByTestId('helper-close').click();
  await expect(bayu.getByTestId('status-chip')).toContainText('not sent');

  await owner.getByTestId('share-email').fill('bukan-email');
  await owner.getByTestId('share-invite').click();
  await expect(owner.getByTestId('share-note')).toContainText('not a complete');
  await owner.getByTestId('share-email').fill(BAYU.email);
  await owner.getByTestId('share-invite').click();
  await expect(owner.getByTestId('share-people')).toContainText(BAYU.name);
  await send(bayu);
  await owner.getByTestId('share-revoke').click();
  await expect(owner.getByTestId('share-nobody')).toBeVisible();
  await owner.getByTestId('share-stop').click();
  await owner.getByTestId('confirm-ok').click();
  await expect(owner.getByTestId('share-dialog')).toHaveCount(0);
  expect(drive.shared()).toEqual([]);
  await owner.getByTestId('btn-share').click();
  await expect(owner.getByTestId('share-create')).toBeVisible();
});

test('invitation links: only this file, the right key, and your own or a known one', async ({ browser }) => {
  const drive = new FakeDrive([OWNER, ANI, BAYU]);
  const { page: owner, link } = await ownerStarts(browser, drive, [ANI]);
  const before = drive.requests.length;
  const ani = await open(browser, drive, ANI, link);
  await expect(ani.getByTestId('helper-dialog')).toBeVisible();
  await expect(ani.getByTestId('drive-signin')).toBeEnabled();
  expect(drive.requests.slice(before)).toEqual(['https://accounts.google.com/gsi/client']);
  await axe(ani);
  await ani.getByTestId('helper-close').click();
  // Somebody put another key in the file (or changed the link): nothing opens.
  const other = link.replace(/\.(.)/, (_, c) => `.${c === 'A' ? 'B' : 'A'}`);
  await ani.getByTestId('btn-open').click();
  await ani.getByTestId('open-link').fill('https://contoh.example/');
  await ani.getByTestId('open-link-go').click();
  await expect(ani.getByTestId('open-error')).toBeVisible();
  await ani.getByTestId('open-link').fill(`https://contoh.example${other}`);
  await ani.getByTestId('open-link-go').click();
  await ani.getByTestId('drive-signin').click();
  await ani.getByTestId('helper-pick').click();
  await ani.getByRole('button', { name: 'Pilih file undangan' }).click();
  await expect(ani.getByTestId('drive-error')).toContainText('does not belong');
  await expect(ani.getByTestId('share-banner')).toHaveCount(0);
  await ani.getByTestId('helper-close').click();
  await ani.goto(link);
  await ani.getByTestId('drive-signin').or(ani.getByTestId('helper-go')).first().click();
  await expect(ani.getByTestId('share-banner')).toBeVisible();
  // The same link again shows the tree that is here already.
  await fill(ani, 'Dewi', 'f-profession', 'Bidan');
  await ani.goto(link);
  await expect(ani.getByTestId('share-banner')).toBeVisible();
  await expect(ani.getByTestId('helper-dialog')).toHaveCount(0);
  await expect(ani.getByTestId('status-chip')).toContainText('not sent');
  await owner.evaluate((l) => (location.hash = l.slice(2)), link);
  await expect(owner.getByTestId('message-dialog').or(owner.getByRole('dialog'))).toContainText('your own tree');
});

test('a backup goes on with sharing on another device; a relative can keep the tree', async ({ browser }) => {
  const drive = new FakeDrive([OWNER, ANI, BAYU]);
  const { page: owner, link } = await ownerStarts(browser, drive, [ANI]);
  const backup = await download(owner, () => owner.getByTestId('btn-save').click());
  const laptop = await open(browser, drive, OWNER);
  await laptop.getByTestId('btn-open').click();
  await laptop.getByTestId('open-file-input').setInputFiles({ name: 'cadangan.sambung', mimeType: 'application/zip', buffer: backup });
  await laptop.getByTestId('open-close').click();
  await laptop.getByTestId('btn-share').click();
  await laptop.getByTestId('drive-signin').click();
  await expect(laptop.getByTestId('share-people')).toContainText(ANI.name);
  await expect(laptop.getByTestId('share-link')).toHaveValue(new RegExp(link.slice(2)));
  // A copy for others does not have the key.
  await owner.getByTestId('btn-export').click();
  await expect(owner.getByTestId('export-dialog')).toBeVisible();

  const ani = await join(browser, drive, ANI, link);
  await fill(ani, 'Dewi', 'f-profession', 'Bidan');
  await ani.getByTestId('btn-save').click();
  const own = await download(ani, () => ani.getByTestId('helper-backup').click());
  expect(inside(own)).toContain('"helper"');
  // Opened elsewhere, it still says that this was not sent.
  const tablet = await open(browser, drive, ANI);
  await tablet.getByTestId('btn-open').click();
  await tablet.getByTestId('open-file-input').setInputFiles({ name: 'isian.sambung', mimeType: 'application/zip', buffer: own });
  await tablet.getByTestId('open-close').click();
  await expect(tablet.getByTestId('status-chip')).toContainText('not sent');
  await expect(ani.getByTestId('status-chip')).toContainText('not sent');
  await ani.getByTestId('btn-save').click();
  await ani.getByTestId('helper-own-tree').click();
  await expect(ani.getByTestId('share-banner')).toHaveCount(0);
  await expect(ani.getByTestId('btn-share')).toBeVisible();
  await ani.getByTestId('btn-open').click();
  await expect(ani.getByTestId('tree-row')).toHaveCount(2);
});

test('the way to the shared copy is not lost: an older file, another account, the bin', async ({ browser }) => {
  const drive = new FakeDrive([OWNER, ANI, BAYU]);
  const owner = await open(browser, drive, OWNER);
  await owner.getByTestId('btn-open').click();
  await owner.getByTestId('open-file-input').setInputFiles({ name: 'keluarga.ged', mimeType: 'text/plain', buffer: Buffer.from(FAMILY) });
  await owner.getByTestId('open-close').click();
  await owner.getByTestId('btn-save').click();
  const [file] = await Promise.all([owner.waitForEvent('download'), owner.getByTestId('save-download').click()]);
  const old = fs.readFileSync(await file.path());
  await owner.getByTestId('btn-share').click();
  await owner.getByTestId('drive-signin').click();
  await owner.getByTestId('share-create').click();
  await owner.getByTestId('share-email').fill(ANI.email);
  await owner.getByTestId('share-invite').click();
  await expect(owner.getByTestId('share-people')).toContainText(ANI.name);
  const link = await owner.getByTestId('share-link').inputValue();
  expect(drive.shared()[0]).toMatchObject({ writersCanShare: false });
  await owner.getByTestId('share-close').click();

  // The backup from before sharing takes the place of the tree.
  await owner.getByTestId('btn-open').click();
  await owner.getByTestId('open-file-input').setInputFiles({ name: 'lama.sambung', mimeType: 'application/zip', buffer: old });
  await owner.getByTestId('known-replace').click();
  await owner.getByTestId('open-close').click();
  await owner.getByTestId('btn-share').click();
  await expect(owner.getByTestId('share-link')).toHaveValue(link);
  await expect(owner.getByTestId('share-people')).toContainText(ANI.name);

  // With another account the copy is not there; only a confirmed "start again" forgets it.
  await owner.getByTestId('drive-signout').click();
  const people = drive.shared()[0];
  people.owner = BAYU.email;
  await owner.getByTestId('drive-signin').click();
  await expect(owner.getByTestId('share-gone')).toBeVisible();
  await owner.getByTestId('share-forget').click();
  await expect(owner.getByTestId('confirm-ok')).toBeVisible();
  await owner.getByTestId('confirm-cancel').click();
  people.owner = OWNER.email;
  await owner.getByTestId('drive-signout').click();
  await owner.getByTestId('drive-signin').click();
  await expect(owner.getByTestId('share-people')).toContainText(ANI.name);
  await owner.getByTestId('share-stop').click();
  await owner.getByTestId('confirm-ok').click();
  await expect(owner.getByTestId('share-dialog')).toHaveCount(0);
  expect(people).toMatchObject({ trashed: true, access: [] });
});

test('an invitation link does not interrupt other work, and signing in does not send', async ({ browser }) => {
  const drive = new FakeDrive([OWNER, ANI, BAYU]);
  const { link } = await ownerStarts(browser, drive, [ANI]);
  const ani = await open(browser, drive, ANI);
  await ani.getByTestId('btn-export').click();
  await ani.evaluate((l) => (location.hash = l.slice(2)), link);
  await expect(ani.getByTestId('export-dialog')).toBeVisible();
  await expect(ani.getByTestId('toast')).toContainText('when this window is closed');
  await ani.keyboard.press('Escape');
  await expect(ani.getByTestId('helper-dialog')).toBeVisible();
  await ani.getByTestId('drive-signin').click();
  await ani.getByTestId('helper-pick').click();
  await ani.getByRole('button', { name: 'Pilih file undangan' }).click();
  await fill(ani, 'Dewi', 'f-profession', 'Bidan');
  await ani.getByTestId('banner-send').click();
  await ani.getByTestId('drive-signout').click();
  const versions = drive.shared()[0].versions.length;
  await ani.getByTestId('drive-signin').click();
  await expect(ani.getByTestId('helper-go')).toBeEnabled();
  expect(drive.shared()[0].versions).toHaveLength(versions);
  await ani.getByTestId('helper-go').click();
  await expect(ani.getByTestId('helper-result')).toContainText('Sent');
});

/** A version written by a relative, with whatever `change` puts in it. */
function write(drive: FakeDrive, change: (doc: any, info: any, zip: Record<string, Uint8Array>) => void) {
  const [file] = drive.shared();
  const zip = unzipSync(file.versions.at(-1)!.bytes);
  const [doc, info] = ['tree.json', 'share.json'].map((n) => JSON.parse(strFromU8(zip[n])));
  info.parent = file.versions.at(-1)!.id;
  delete info.byOwner;
  change(doc, info, zip);
  zip['tree.json'] = strToU8(JSON.stringify(doc));
  zip['share.json'] = strToU8(JSON.stringify(info));
  drive.addVersion(file, Buffer.from(zipSync(zip)));
}
const RARA = 'f'.repeat(32);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('the review shows new people, extra photos and every answer, and a damaged file does not break the app', async ({ browser }) => {
  const drive = new FakeDrive([OWNER, ANI, BAYU]);
  const { page: owner } = await ownerStarts(browser, drive, [ANI]);
  const errors: string[] = [];
  owner.on('pageerror', (e) => errors.push(e.message));
  write(drive, (doc, info, zip) => {
    doc.persons.I9 = { ...doc.persons.I2, id: 'I9', uid: RARA, givenName: 'Rara', birthDate: '2002', birthPlace: 'Malang', profession: 5 };
    doc.order.push('I9');
    doc.families.F1.children.push('I9');
    doc.persons.I3.birthPlace = { a: 1 };
    doc.settings.background = null;
    doc.media.Mfoto = { id: 'Mfoto', fileName: 'x.png', mime: 'image/png', sourcePath: '', available: true };
    doc.gallery = { I2: ['Mfoto'], I9: ['Mfoto'] };
    zip['media/Mfoto.png'] = PNG;
    const at = Date.now();
    info.by = { [`${RARA} person`]: { n: ANI.name, at }, [`${RARA} birthDate`]: { n: ANI.name, at }, [`${doc.persons.I2.uid} photos`]: { n: BAYU.name, at } };
    info.others = [{ id: 'o1', key: `${RARA} birthDate`, value: '2001', n: BAYU.name, at }];
    info.niks = [{ id: 'n1', uid: doc.persons.I2.uid, box: 'AAAA', n: ANI.name, at }];
  });
  await review(owner);
  const dialog = owner.getByTestId('merge-dialog');
  await expect(dialog.getByTestId('merge-about')).toContainText('Malang');
  await expect(dialog.getByTestId('merge-about').locator('img')).toHaveCount(1);
  const born = dialog.getByTestId('merge-conflict').getByTestId('merge-item');
  await expect(born).toContainText(ANI.name);
  await expect(born).toContainText('2002');
  await expect(born.getByTestId('merge-mine')).toHaveCount(0);
  await born.locator('label', { hasText: '2001' }).click();
  await expect(born.locator('label', { hasText: '2001' }).locator('input')).toBeChecked();
  await dialog.getByTestId('merge-fills').locator('summary').click();
  const photo = dialog.getByTestId('merge-item').filter({ hasText: 'Extra photo' });
  await expect(photo.locator('img')).toHaveCount(1);
  await expect(photo).toContainText(BAYU.name);
  await photo.getByTestId('merge-mine').check();
  await dialog.getByTestId('merge-drop').check();
  await axe(owner);
  await dialog.getByTestId('merge-apply').click();
  await owner.getByTestId('share-publish').click();
  await expect(owner.getByTestId('share-note')).toContainText('up to date');
  await expect(owner.getByTestId('share-waiting')).toHaveText('Nothing new from relatives.');
  const zip = unzipSync(drive.shared()[0].versions.at(-1)!.bytes);
  const [doc, info] = ['tree.json', 'share.json'].map((n) => JSON.parse(strFromU8(zip[n])));
  const people = Object.values(doc.persons) as { id: string; uid: string; givenName: string; birthDate: string }[];
  const rara = people.find((p) => p.uid === RARA)!;
  expect(rara.birthDate).toBe('2001');
  expect(Object.keys(doc.gallery)).toEqual([rara.id]);
  expect([info.niks, info.others]).toEqual([[], []]);
  await owner.reload();
  await expect(card(owner, 'Rara')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a copy that cannot be read can still be stopped', async ({ browser }) => {
  const drive = new FakeDrive([OWNER, ANI]);
  const { page: owner } = await ownerStarts(browser, drive, [ANI]);
  write(drive, (_doc, info) => (info.v = 2));
  await owner.getByTestId('btn-share').click();
  await expect(owner.getByTestId('drive-error')).toContainText('newer version');
  await expect(owner.getByTestId('share-people')).toContainText(ANI.name);
  await expect(owner.getByTestId('share-review')).toHaveCount(0);
  await owner.getByTestId('share-stop').click();
  await owner.getByTestId('confirm-ok').click();
  await expect(owner.getByTestId('share-dialog')).toHaveCount(0);
  expect(drive.shared()).toEqual([]);
});

test('the owner is told when an answer would share somebody from outside the branch', async ({ browser }) => {
  const drive = new FakeDrive([OWNER, ANI]);
  const { page: owner } = await ownerStarts(browser, drive, [], async (page) => {
    await page.getByTestId('share-branch').check();
    await page.getByTestId('share-root').selectOption({ label: 'Budi Contoh' });
  });
  write(drive, (doc) => {
    doc.persons.I9 = { ...doc.persons.I2, id: 'I9', uid: RARA, givenName: 'Tamu', surnameAtBirth: 'Lain', surnameNow: '', gender: 'male', birthDate: '1950' };
    doc.order.push('I9');
    doc.families.F1.children.push('I9');
  });
  await review(owner);
  await expect(owner.getByTestId('merge-outside')).toHaveCount(0);
  await owner.getByTestId('merge-link').selectOption({ index: 1 });
  await expect(owner.getByTestId('merge-outside')).toContainText('Tamu Lain is not in the shared copy yet');
  await owner.getByTestId('merge-link').selectOption('new');
  await expect(owner.getByTestId('merge-outside')).toHaveCount(0);
});

test('a stored tree that cannot be drawn does not lock the other trees away', async ({ browser }) => {
  const page = await open(browser, new FakeDrive(), OWNER);
  await page.getByTestId('btn-open').click();
  await page.getByTestId('open-file-input').setInputFiles({ name: 'keluarga.ged', mimeType: 'text/plain', buffer: Buffer.from(FAMILY) });
  await page.getByTestId('open-close').click();
  await expect(card(page, 'Dewi')).toBeVisible();
  await page.waitForTimeout(1000);
  await page.evaluate(() => new Promise<void>((done, fail) => {
    const req = indexedDB.open('sambungdulur');
    req.onsuccess = () => {
      const t = req.result.transaction('docs', 'readwrite');
      const s = t.objectStore('docs');
      s.openCursor().onsuccess = (e) => {
        const c = (e.target as IDBRequest<IDBCursorWithValue | null>).result;
        if (!c) return;
        c.value.persons.I2.birthDate = 5;
        c.update(c.value);
        c.continue();
      };
      t.oncomplete = () => (req.result.close(), done());
      t.onabort = () => fail(t.error);
    };
  }));
  await page.reload();
  await expect(page.getByTestId('crash')).toBeVisible();
  await axe(page);
  const [saved] = await Promise.all([page.waitForEvent('download'), page.getByTestId('crash-save').click()]);
  expect(inside(fs.readFileSync(await saved.path()))).toContain('Dewi');
  await page.getByTestId('crash-new').click();
  await expect(page.getByTestId('btn-open')).toBeVisible();
  await page.getByTestId('btn-open').click();
  await expect(page.getByTestId('open-dialog')).toContainText('keluarga');
});

test('@mobile a relative fills in and sends on a phone', async ({ browser }) => {
  const drive = new FakeDrive([OWNER, ANI, BAYU]);
  const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
  const { link } = await ownerStarts(browser, drive, [ANI]);
  const ani = await join(browser, drive, ANI, link, phone);
  await axe(ani);
  expect(await ani.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await ani.getByTestId('banner-send').click();
  await ani.getByTestId('helper-go').click();
  await expect(ani.getByTestId('helper-result')).toContainText('already');
  await ani.getByTestId('helper-close').click();
  await ani.getByTestId('btn-more').click();
  await ani.getByTestId('more-share').click();
  await expect(ani.getByTestId('helper-dialog')).toBeVisible();
});
