import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import fs from 'node:fs';
import { FakeDrive } from './fakeDrive';

const NIK = '0000000000000001';
const person = (id: string, name: string, extra = '') => `0 @${id}@ INDI\n1 NAME ${name} /Contoh/\n1 SEX M\n${extra}`;
const FAMILY = `0 HEAD\n1 CHAR UTF-8\n${person('I1', 'Budi', '1 FAMS @F1@\n')}${person('I2', 'Dewa', '1 FAMC @F1@\n')}0 @F1@ FAM\n1 HUSB @I1@\n1 CHIL @I2@\n0 TRLR\n`;
const card = (page: Page, name: string) => page.locator('g.person', { hasText: name });
const file = (name: string, content: string | Buffer) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(content) });

async function launch(page: Page, drive?: FakeDrive) {
  await drive?.attach(page.context());
  await page.addInitScript(() => {
    localStorage.setItem('sambungdulur.lang', 'en');
    localStorage.setItem('sambungdulur.onboarded', '1');
  });
  await page.goto('/');
  await expect(page.getByTestId('btn-open')).toBeVisible();
}
async function start(page: Page, drive?: FakeDrive, text = FAMILY) {
  await launch(page, drive);
  await openFile(page, 'keluarga.ged', text);
  await expect(page.getByTestId('open-report')).toBeVisible();
  await page.getByTestId('open-close').click();
}
async function openFile(page: Page, name: string, content: string | Buffer) {
  await page.getByTestId('btn-open').click();
  await page.getByTestId('open-file-input').setInputFiles(file(name, content));
}
/** Reloads and waits until the tree stops moving: while it does, React can miss a click on a checkbox. */
async function reload(page: Page, name: string) {
  await page.reload();
  await card(page, name).hover({ trial: true });
}
async function rename(page: Page, from: string, to: string) {
  await page.getByTestId('btn-search').click();
  await page.getByTestId('search-input').fill(from);
  await page.getByTestId('search-input').press('Enter');
  await expect(page.getByTestId('selected-name')).toContainText(from);
  await page.getByTestId('edit-person').click();
  await page.getByTestId('f-given').fill(to);
  await page.getByTestId('f-save').click();
  await expect(page.getByTestId('edit-form')).toHaveCount(0);
}
/** Opens the Google Drive dialog from Save; signs in when this session has not yet. */
async function driveSave(page: Page, signIn = false) {
  await page.getByTestId('btn-save').click();
  await page.getByTestId('save-drive').click();
  if (signIn) await page.getByTestId('drive-signin').click();
}
const saved = (page: Page) => expect(page.getByTestId('toast').filter({ hasText: 'Saved to Google Drive' }).last()).toBeVisible();
/** A backup as another device would have made it. */
const altered = (bytes: Buffer, change: (doc: Record<string, any>) => void, media: Record<string, Uint8Array> = {}) => {
  const files = unzipSync(bytes);
  const doc = JSON.parse(strFromU8(files['tree.json']));
  change(doc);
  return Buffer.from(zipSync({ ...files, ...media, 'tree.json': strToU8(JSON.stringify(doc)) }));
};
const renamed = (from: string, to: string) => (doc: Record<string, any>) => {
  for (const p of Object.values<any>(doc.persons)) if (p.givenName === from) p.givenName = to;
};
const locked = (bytes: Buffer) => bytes.subarray(0, 5).toString() === 'SDENC';
async function chooseSandi(page: Page) {
  await page.getByTestId('save-protect').check();
  await page.getByTestId('save-password').fill('sandi keluarga');
  await page.getByTestId('save-password-again').fill('sandi keluarga');
}
const names = (bytes: Buffer) => {
  const doc = JSON.parse(strFromU8(unzipSync(bytes)['tree.json'])) as { order: string[]; persons: Record<string, { givenName: string }> };
  return doc.order.map((id) => doc.persons[id].givenName).sort();
};

test('Google is contacted only from the Drive dialog; later saves update the same file', async ({ page }) => {
  const drive = new FakeDrive();
  const outside: string[] = [];
  page.on('request', (r) => !/^(http:\/\/127\.0\.0\.1:4173|blob:|data:)/.test(r.url()) && outside.push(r.url()));
  await start(page, drive);
  await rename(page, 'Dewa', 'Dewa Satu');
  await page.getByTestId('btn-save').click();
  await expect(page.getByTestId('save-dialog')).toBeVisible();
  expect(outside).toEqual([]);
  await page.getByTestId('save-drive').click();
  await expect(page.getByTestId('drive-signin')).toBeEnabled();
  expect(outside).toEqual(['https://accounts.google.com/gsi/client']);
  await page.getByTestId('drive-signin').click();
  await saved(page);
  await expect(page.getByTestId('drive-dialog')).toHaveCount(0);
  await expect(page.getByTestId('status-chip')).not.toHaveClass(/dirty/);
  expect(drive.backups()).toHaveLength(1);
  const [backup] = drive.backups();
  expect(backup).toMatchObject({ name: 'keluarga.sambung', appProperties: { people: '2', encrypted: '0' } });
  expect(drive.files.find((f) => f.name === 'SambungDulur')?.id).toBe(backup.parents![0]);
  expect(names(backup.versions[0].bytes)).toEqual(['Budi', 'Dewa Satu']);

  // Still signed in: the next save needs no second question.
  await rename(page, 'Dewa Satu', 'Dewa Dua');
  await driveSave(page);
  await expect.poll(() => backup.versions.length).toBe(2);
  await expect(page.getByTestId('drive-dialog')).toHaveCount(0);

  // After a reload the token is gone, but the tree remembers its file and version.
  await reload(page, 'Dewa Dua');
  await rename(page, 'Dewa Dua', 'Dewa Tiga');
  await driveSave(page, true);
  await saved(page);
  expect(drive.backups()).toHaveLength(1);
  expect(names(backup.versions.at(-1)!.bytes)).toEqual(['Budi', 'Dewa Tiga']);
});

test('two devices: a newer Drive version is noticed, merged and saved without losing either change', async ({ page, browser }) => {
  const drive = new FakeDrive();
  await start(page, drive);
  await driveSave(page, true);
  await saved(page);
  const [backup] = drive.backups();

  const other = await browser.newPage();
  await launch(other, drive);
  await other.getByTestId('btn-open').click();
  await other.getByTestId('open-drive').click();
  await other.getByTestId('drive-signin').click();
  await expect(other.getByTestId('drive-account')).toContainText('contoh@example.com');
  await other.getByTestId('drive-pick').click();
  await expect(other.getByTestId('open-report')).toContainText('keluarga.sambung');
  await other.getByTestId('open-close').click();
  await rename(other, 'Budi', 'Budi Santoso');
  await driveSave(other);
  await saved(other);
  await other.close();
  expect(backup.versions).toHaveLength(2);

  await rename(page, 'Dewa', 'Dewa Putra');
  await driveSave(page);
  await expect(page.getByTestId('drive-conflict')).toContainText('not on this device yet');
  expect(backup.versions).toHaveLength(2);
  await page.getByTestId('drive-merge').click();
  await expect(page.getByTestId('merge-dialog')).toBeVisible();
  const budi = page.getByTestId('merge-item').filter({ hasText: 'Budi Santoso' });
  await budi.getByTestId('merge-theirs').check();
  await page.getByTestId('merge-apply').click();
  await expect(page.getByTestId('toast').filter({ hasText: 'Save to Google Drive again' })).toBeVisible();
  await expect(card(page, 'Budi Santoso')).toBeVisible();

  // Undoing the merge also forgets that the Drive version was included; redoing remembers it.
  await page.getByTestId('tree-canvas').focus();
  await page.keyboard.press('Control+z');
  await expect(card(page, 'Budi Santoso')).toHaveCount(0);
  await driveSave(page);
  await expect(page.getByTestId('drive-conflict')).toBeVisible();
  await page.getByTestId('drive-close').click();
  await page.getByTestId('tree-canvas').focus();
  await page.keyboard.press('Control+y');
  await expect(card(page, 'Budi Santoso')).toBeVisible();
  await driveSave(page);
  await expect.poll(() => backup.versions.length).toBe(3);
  expect(names(backup.versions[2].bytes)).toEqual(['Budi Santoso', 'Dewa Putra']);
});

test('a version saved at the same moment is reported and can still be merged', async ({ page }) => {
  const drive = new FakeDrive();
  await start(page, drive);
  await driveSave(page, true);
  await saved(page);
  const [backup] = drive.backups();
  const files = unzipSync(backup.versions[0].bytes);
  const theirs = Buffer.from(zipSync({ ...files, 'tree.json': strToU8(strFromU8(files['tree.json']).replace('"Budi"', '"Budi Barat"')) }));
  await rename(page, 'Dewa', 'Dewa Timur');
  drive.duringUpload = () => drive.addVersion(backup, theirs);
  await driveSave(page);
  await expect(page.getByTestId('drive-overtaken')).toBeVisible();
  await expect(page.getByTestId('status-chip')).not.toHaveClass(/dirty/);
  await page.getByTestId('drive-merge').click();
  await page.getByTestId('merge-item').filter({ hasText: 'Budi Barat' }).getByTestId('merge-theirs').check();
  await page.getByTestId('merge-apply').click();
  await expect(card(page, 'Budi Barat')).toBeVisible();
  await driveSave(page);
  await expect.poll(() => backup.versions.length).toBe(4);
  expect(names(backup.versions[3].bytes)).toEqual(['Budi Barat', 'Dewa Timur']);
});

test('a save that ends after another tab took over does not write the older tree back', async ({ page, context }) => {
  const drive = new FakeDrive();
  await start(page, drive);
  await rename(page, 'Dewa', 'Dewa Satu');
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  drive.fault = async (_route, url) => {
    if (url.searchParams.has('upload_id')) await held;
    return false;
  };
  await driveSave(page, true);
  await expect.poll(() => drive.requests.some((r) => r.startsWith('PUT'))).toBe(true);
  const second = await context.newPage();
  await launch(second);
  await second.getByTestId('take-over').click();
  await expect(second.getByTestId('other-tab')).toHaveCount(0);
  await second.getByTestId('tree-title').fill('Dari tab kedua');
  await second.waitForTimeout(700);
  release();
  await expect.poll(() => drive.backups().length).toBe(1);
  await page.waitForTimeout(700);
  await second.reload();
  await expect(second.getByTestId('tree-title')).toHaveValue('Dari tab kedua');
  await expect(second.getByTestId('status-chip')).toHaveClass(/dirty/);
});

test('replacing, a deleted Drive file, and an older file opened again never overwrite silently', async ({ page }) => {
  const drive = new FakeDrive();
  await start(page, drive);
  await driveSave(page, true);
  await saved(page);
  const [backup] = drive.backups();
  const old = backup.versions[0].bytes;
  await rename(page, 'Dewa', 'Dewa Baru');
  await driveSave(page);
  await expect.poll(() => backup.versions.length).toBe(2);
  await expect(page.getByTestId('drive-dialog')).toHaveCount(0);

  // The older file takes the tree's place: it does not contain what Drive has, so saving asks.
  await openFile(page, 'lama.sambung', old);
  await page.getByTestId('known-replace').click();
  await expect(page.getByTestId('open-report')).toBeVisible();
  await page.getByTestId('open-close').click();
  await driveSave(page);
  await expect(page.getByTestId('drive-conflict')).toBeVisible();
  expect(backup.versions).toHaveLength(2);
  await page.getByTestId('drive-replace').click();
  await expect.poll(() => backup.versions.length).toBe(3);
  await expect(page.getByTestId('drive-dialog')).toHaveCount(0);
  expect(names(backup.versions[2].bytes)).toEqual(['Budi', 'Dewa']);

  backup.trashed = true;
  await driveSave(page);
  await expect(page.getByTestId('drive-gone')).toBeVisible();
  expect(drive.backups()).toHaveLength(0);
  await page.getByTestId('drive-new').click();
  await expect.poll(() => drive.backups().length).toBe(1);
  expect(drive.files.filter((f) => f.name === 'SambungDulur')).toHaveLength(1);
});

test('failures say what to do and leave the tree marked as not backed up', async ({ page }) => {
  const drive = new FakeDrive();
  drive.signIn = { error_type: 'popup_closed' };
  await start(page, drive);
  await rename(page, 'Dewa', 'Dewa Satu');
  await driveSave(page, true);
  await expect(page.getByTestId('drive-error')).toContainText('closed before');
  drive.signIn = { scope: 'openid' };
  await reload(page, 'Dewa Satu');
  await driveSave(page, true);
  await expect(page.getByTestId('drive-error')).toContainText('access was not given');
  drive.signIn = {};
  await reload(page, 'Dewa Satu');

  const answers: [string, (route: import('@playwright/test').Route) => Promise<void>, RegExp][] = [
    ['full', (r) => r.fulfill({ status: 403, headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ error: { message: 'x', errors: [{ reason: 'storageQuotaExceeded' }] } }) }), /storage is full/],
    ['offline', (r) => r.abort('internetdisconnected'), /cannot be reached/],
    ['other', (r) => r.fulfill({ status: 500, headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ error: { message: 'Backend trouble' } }) }), /Backend trouble/],
  ];
  await driveSaveWith(answers[0]);
  async function driveSaveWith([, answer, text]: (typeof answers)[number], signIn = true) {
    drive.fault = async (route, url) => (url.pathname.startsWith('/upload') ? (await answer(route), true) : false);
    await driveSave(page, signIn);
    await expect(page.getByTestId('drive-error')).toContainText(text);
    await page.getByTestId('drive-close').click();
  }
  await driveSaveWith(answers[1], false);
  await driveSaveWith(answers[2], false);
  await expect(page.getByTestId('status-chip')).toHaveClass(/dirty/);
  expect(drive.backups()).toHaveLength(0);

  // The hour is over: sign in again and it carries on.
  let once = true;
  drive.fault = async (route) => {
    if (!once) return false;
    once = false;
    await route.fulfill({ status: 401, headers: { 'access-control-allow-origin': '*' }, body: '{}' });
    return true;
  };
  await driveSave(page);
  await expect(page.getByTestId('drive-error')).toContainText('session has ended');
  await page.getByTestId('drive-signin').click();
  await saved(page);
  await expect(page.getByTestId('status-chip')).not.toHaveClass(/dirty/);

  // Signing out: the next visit asks for the account again.
  await page.getByTestId('btn-open').click();
  await page.getByTestId('open-drive').click();
  await expect(page.getByTestId('drive-file')).toHaveCount(1);
  await page.getByTestId('drive-signout').click();
  await expect(page.getByTestId('drive-file')).toHaveCount(0);
  await expect(page.getByTestId('drive-signin')).toBeEnabled();
});

test('the privacy and about pages explain Google Drive and work offline', async ({ page, context }) => {
  await launch(page);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await context.setOffline(true);
  await page.goto('/privasi.html');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Kebijakan privasi');
  await expect(page.locator('body')).toContainText('Google API Services User Data Policy');
  expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id)).toEqual([]);
  await page.goto('/tentang.html');
  await expect(page.getByRole('link', { name: 'Kebijakan privasi' })).toHaveAttribute('href', 'privasi.html');
  expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id)).toEqual([]);
  await page.goto('/');
  await expect(page.getByTestId('btn-open')).toBeVisible();
});

test('a password protects the file; wrong and forgotten passwords are handled', async ({ page }) => {
  await start(page, undefined, FAMILY.replace('1 SEX M\n', `1 SEX M\n1 _NIK ${NIK}\n`));
  await page.getByTestId('btn-save').click();
  await expect(page.getByTestId('save-nik')).toBeVisible();
  await page.getByTestId('save-protect').check();
  await expect(page.getByTestId('save-nik')).toHaveCount(0);
  await page.getByTestId('save-password').fill('pendek');
  await page.getByTestId('save-download').click();
  await expect(page.getByTestId('save-problem')).toContainText('at least 8');
  await page.getByTestId('save-password').fill('sandi keluarga');
  await page.getByTestId('save-password-again').fill('sandi keluarge');
  await page.getByTestId('save-download').click();
  await expect(page.getByTestId('save-problem')).toContainText('not the same');
  await page.getByTestId('save-password-again').fill('sandi keluarga');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('save-download').click()]);
  const bytes = fs.readFileSync((await dl.path())!);
  expect(bytes.subarray(0, 5).toString()).toBe('SDENC');
  expect(bytes.includes(NIK)).toBe(false);

  // The shortcut keeps using the password while the app is open, and asks after that.
  await page.getByTestId('tree-canvas').focus();
  const [again] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
  expect(fs.readFileSync((await again.path())!).subarray(0, 5).toString()).toBe('SDENC');
  await reload(page, 'Dewa');
  await page.getByTestId('tree-canvas').focus();
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-protect')).toBeChecked();
  await page.getByTestId('save-protect').uncheck();
  await expect(page.getByTestId('save-unlocked')).toBeVisible();
  await page.getByTestId('save-cancel').click();

  await openFile(page, 'terkunci.sambung', bytes);
  await page.getByTestId('password-cancel').click();
  await expect(page.getByTestId('open-error')).toHaveCount(0);
  await page.getByTestId('open-file-input').setInputFiles(file('terkunci.sambung', bytes));
  await expect(page.getByTestId('password-wrong')).toHaveCount(0);
  await page.getByTestId('password-input').fill('salah semua');
  await page.getByTestId('password-ok').click();
  await expect(page.getByTestId('password-wrong')).toBeVisible();
  await page.getByTestId('password-input').fill('sandi keluarga');
  await page.keyboard.press('Enter');
  await page.getByTestId('known-replace').click();
  await expect(page.getByTestId('open-report')).toContainText('People: 2');
});

test('an encrypted backup in Drive hides its content and opens on another device', async ({ page, browser }) => {
  const drive = new FakeDrive();
  await start(page, drive, FAMILY.replace('1 SEX M\n', `1 SEX M\n1 _NIK ${NIK}\n`));
  await page.getByTestId('btn-save').click();
  await page.getByTestId('save-protect').check();
  await page.getByTestId('save-password').fill('sandi keluarga');
  await page.getByTestId('save-password-again').fill('sandi keluarga');
  await page.getByTestId('save-drive').click();
  await page.getByTestId('drive-signin').click();
  await saved(page);
  const [backup] = drive.backups();
  expect(backup.appProperties.encrypted).toBe('1');
  expect(backup.versions[0].bytes.subarray(0, 5).toString()).toBe('SDENC');

  const other = await browser.newPage();
  await launch(other, drive);
  await other.getByTestId('btn-open').click();
  await other.getByTestId('open-drive').click();
  await other.getByTestId('drive-signin').click();
  await expect(other.getByTestId('drive-file')).toContainText('with password');
  await other.getByTestId('drive-pick').click();
  await other.getByTestId('password-input').fill('sandi keluarga');
  await other.getByTestId('password-ok').click();
  await expect(other.getByTestId('open-report')).toBeVisible();
  await other.getByTestId('open-close').click();
  await expect(card(other, 'Dewa')).toBeVisible();
  // It stays protected from there on.
  await other.getByTestId('btn-save').click();
  await expect(other.getByTestId('save-protect')).toBeChecked();
  await other.getByTestId('save-drive').click();
  await expect.poll(() => backup.versions.length).toBe(2);
  expect(backup.versions[1].bytes.subarray(0, 5).toString()).toBe('SDENC');
  await other.close();
});

test('merging a password backup keeps the password, and replacing it without one warns', async ({ page, browser }) => {
  const drive = new FakeDrive();
  await start(page, drive, FAMILY.replace('1 SEX M\n', `1 SEX M\n1 _NIK ${NIK}\n`));
  await driveSave(page, true);
  await saved(page);
  const [backup] = drive.backups();
  const other = await browser.newPage();
  await launch(other, drive);
  await openFile(other, 'salinan.sambung', backup.versions[0].bytes);
  await other.getByTestId('open-close').click();
  await rename(other, 'Dewa', 'Dewa Jauh');
  await other.getByTestId('btn-save').click();
  await chooseSandi(other);
  await other.getByTestId('save-drive').click();
  await other.getByTestId('drive-signin').click();
  await other.getByTestId('drive-replace').click();
  await expect.poll(() => backup.versions.length).toBe(2);
  await other.close();
  expect(locked(backup.versions[1].bytes)).toBe(true);

  await rename(page, 'Budi', 'Budi Dekat');
  await driveSave(page);
  await expect(page.getByTestId('drive-unlocked')).toBeVisible();
  await page.getByTestId('drive-merge').click();
  await page.getByTestId('password-input').fill('sandi keluarga');
  await page.getByTestId('password-ok').click();
  await page.getByTestId('merge-apply').click();
  await expect(page.getByTestId('merge-dialog')).toHaveCount(0);
  await page.getByTestId('btn-save').click();
  await expect(page.getByTestId('save-protect')).toBeChecked();
  await page.getByTestId('save-drive').click();
  await expect.poll(() => backup.versions.length).toBe(3);
  expect(locked(backup.versions[2].bytes)).toBe(true);
});

test('merging brings the original KK documents, and leaving them out later warns', async ({ page }) => {
  const drive = new FakeDrive();
  await start(page, drive);
  await driveSave(page, true);
  await saved(page);
  const [backup] = drive.backups();
  const withCard = (doc: Record<string, any>) => {
    const id = doc.order[0];
    doc.kkSources = { k: { id: 'k', fileName: 'kk.jpg', anchorId: id, importedAt: '', mediaId: 'K1', claims: [{ personId: id, page: 1, row: 1, rowKey: 'r', fields: { nik: NIK } }] } };
    doc.media.K1 = { id: 'K1', fileName: 'kk.jpg', mime: 'image/jpeg', sourcePath: '', available: false, document: true };
  };
  const without = altered(backup.versions[0].bytes, withCard);
  const originals = altered(backup.versions[0].bytes, withCard, { 'media/K1.jpg': new Uint8Array([1, 2, 3]) });
  await openFile(page, 'tanpa-asli.sambung', without);
  await page.getByTestId('known-replace').click();
  await expect(page.getByTestId('open-report')).toBeVisible();
  await page.getByTestId('open-close').click();
  drive.addVersion(backup, originals);
  await driveSave(page);
  await page.getByTestId('drive-merge').click();
  await page.getByTestId('merge-apply').click();
  await expect(page.getByTestId('merge-dialog')).toHaveCount(0);
  await page.getByTestId('btn-save').click();
  const box = page.getByTestId('save-originals');
  await expect(box).toBeChecked();
  await box.uncheck();
  await expect(page.getByTestId('save-originals-removed')).toBeVisible();
  await box.check();
  await page.getByTestId('save-drive').click();
  await expect.poll(() => backup.versions.length).toBe(3);
  expect([...unzipSync(backup.versions[2].bytes)['media/K1.jpg']]).toEqual([1, 2, 3]);
});

test('a version saved at the same moment is asked about until it is settled, with its title', async ({ page }) => {
  const drive = new FakeDrive();
  await start(page, drive);
  await driveSave(page, true);
  await saved(page);
  const [backup] = drive.backups();
  const theirs = altered(backup.versions[0].bytes, (doc) => (renamed('Budi', 'Budi Barat')(doc), (doc.title = 'Judul Barat')));
  drive.duringUpload = () => drive.addVersion(backup, theirs);
  await rename(page, 'Dewa', 'Dewa Timur');
  await driveSave(page);
  await expect(page.getByTestId('drive-overtaken')).toBeVisible();
  await page.getByTestId('drive-close').click();
  await reload(page, 'Dewa Timur');
  await driveSave(page, true);
  await expect(page.getByTestId('drive-conflict')).toBeVisible();
  expect(backup.versions).toHaveLength(3);
  await page.getByTestId('drive-merge').click();
  await expect(page.getByTestId('merge-look')).not.toBeChecked();
  await page.getByTestId('merge-look').check();
  await page.getByTestId('merge-apply').click();
  await expect(page.getByTestId('tree-title')).toHaveValue('Judul Barat');
  await driveSave(page);
  await expect.poll(() => backup.versions.length).toBe(4);
});

test('merging another Drive version does not settle the one that was overtaken', async ({ page }) => {
  const drive = new FakeDrive();
  await start(page, drive);
  await driveSave(page, true);
  await saved(page);
  const [backup] = drive.backups();
  drive.duringUpload = () => drive.addVersion(backup, altered(backup.versions[0].bytes, renamed('Budi', 'Budi Barat')));
  await rename(page, 'Dewa', 'Dewa Timur');
  await driveSave(page);
  await expect(page.getByTestId('drive-overtaken')).toBeVisible();
  await page.getByTestId('drive-close').click();
  // The newest version in Drive is this device's own; the overtaken one is only in the history.
  drive.addVersion(backup, altered(backup.versions[2].bytes, renamed('Dewa', 'Dewa Selatan')));
  await page.getByTestId('btn-open').click();
  await page.getByTestId('open-drive').click();
  await page.getByTestId('drive-pick').click();
  await page.getByTestId('known-merge').click();
  await page.getByTestId('merge-apply').click();
  await driveSave(page);
  await expect(page.getByTestId('drive-conflict')).toBeVisible();
  await page.getByTestId('drive-merge').click();
  await page.getByTestId('merge-item').filter({ hasText: 'Budi Barat' }).getByTestId('merge-theirs').check();
  await page.getByTestId('merge-apply').click();
  await driveSave(page);
  await expect.poll(() => backup.versions.length).toBe(5);
  expect(names(backup.versions[4].bytes)[0]).toBe('Budi Barat');
});

test('the stored tree never names a Drive version it does not contain', async ({ page }) => {
  const drive = new FakeDrive();
  await start(page, drive);
  await driveSave(page, true);
  await saved(page);
  const [backup] = drive.backups();
  page.on('dialog', (d) => void d.accept());

  // Redo of a merge, and the page closes before the autosave.
  drive.addVersion(backup, altered(backup.versions[0].bytes, renamed('Budi', 'Budi Jauh')));
  await driveSave(page);
  await page.getByTestId('drive-merge').click();
  await page.getByTestId('merge-theirs').check();
  await page.getByTestId('merge-apply').click();
  await expect(card(page, 'Budi Jauh')).toBeVisible();
  await page.getByTestId('tree-canvas').focus();
  await page.keyboard.press('Control+z');
  await expect(card(page, 'Budi Jauh')).toHaveCount(0);
  await page.waitForTimeout(700);
  await page.keyboard.press('Control+y');
  await page.waitForTimeout(150);
  await page.reload();
  await expect(page.getByTestId('btn-save')).toBeVisible();
  await expect(card(page, 'Dewa')).toBeVisible();
  const contains = await card(page, 'Budi Jauh').count();
  await driveSave(page, true);
  if (contains) await expect.poll(() => backup.versions.length).toBe(3);
  else await expect(page.getByTestId('drive-conflict')).toBeVisible();
});

test('when the tree cannot be stored, a Drive save is not remembered as if it was', async ({ page }) => {
  const drive = new FakeDrive();
  await start(page, drive);
  await driveSave(page, true);
  await saved(page);
  const [backup] = drive.backups();
  page.on('dialog', (d) => void d.accept());
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
      if (this.name === 'docs') throw new DOMException('full', 'QuotaExceededError');
      return put.apply(this, args);
    };
  });
  await rename(page, 'Dewa', 'Dewa Penuh');
  await driveSave(page);
  await expect.poll(() => backup.versions.length).toBe(2);
  await expect(page.getByTestId('toast').filter({ hasText: /stor/i }).first()).toBeVisible();
  await reload(page, 'Dewa');
  await expect(card(page, 'Dewa Penuh')).toHaveCount(0);
  await driveSave(page, true);
  await expect(page.getByTestId('drive-conflict')).toBeVisible();
  expect(backup.versions).toHaveLength(2);
});

test('a password is kept when saving to Drive fails, and is not called wrong before it is typed', async ({ page }) => {
  const drive = new FakeDrive();
  await start(page, drive);
  await page.getByTestId('btn-save').click();
  await chooseSandi(page);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('save-download').click()]);
  const old = fs.readFileSync((await dl.path())!);
  await reload(page, 'Dewa');
  await page.getByTestId('btn-save').click();
  await page.getByTestId('save-protect').uncheck();
  await Promise.all([page.waitForEvent('download'), page.getByTestId('save-download').click()]);

  drive.fault = async (route, url) => (url.pathname.startsWith('/upload') ? (await route.abort('internetdisconnected'), true) : false);
  await page.getByTestId('btn-save').click();
  await page.getByTestId('save-protect').check();
  await page.getByTestId('save-password').fill('sandi yang lain');
  await page.getByTestId('save-password-again').fill('sandi yang lain');
  await page.getByTestId('save-drive').click();
  await page.getByTestId('drive-signin').click();
  await expect(page.getByTestId('drive-error')).toBeVisible();
  await page.getByTestId('drive-close').click();
  await page.getByTestId('tree-canvas').focus();
  const [again] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
  expect(locked(fs.readFileSync((await again.path())!))).toBe(true);

  await openFile(page, 'lama.sambung', old);
  await expect(page.getByTestId('password-input')).toBeVisible();
  await expect(page.getByTestId('password-wrong')).toHaveCount(0);
  await page.getByTestId('password-input').fill('sandi keluarga');
  await page.getByTestId('password-ok').click();
  await expect(page.getByTestId('known-replace')).toBeVisible();
});

test('the back button does not leave a running Drive save, but does cancel the password question @mobile', async ({ page }) => {
  const drive = new FakeDrive();
  await start(page, drive);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  drive.fault = async (_route, url) => (url.searchParams.has('upload_id') && (await held), false);
  await page.getByTestId('btn-save').click();
  await chooseSandi(page);
  await page.getByTestId('save-drive').click();
  await page.getByTestId('drive-signin').click();
  await expect.poll(() => drive.requests.some((r) => r.startsWith('PUT'))).toBe(true);
  for (let i = 0; i < 2; i++) {
    await page.evaluate(() => history.back());
    await page.waitForTimeout(200);
    await expect(page.getByTestId('drive-busy')).toBeVisible();
  }
  release();
  await saved(page);
  await expect(page.getByTestId('drive-dialog')).toHaveCount(0);

  await page.reload();
  await openFile(page, 'terkunci.sambung', drive.backups()[0].versions[0].bytes);
  await expect(page.getByTestId('password-dialog')).toBeVisible();
  await page.evaluate(() => history.back());
  await expect(page.getByTestId('password-dialog')).toHaveCount(0);
  await expect(page.getByTestId('open-dialog')).toBeVisible();
  await page.evaluate(() => history.back());
  await expect(page.getByTestId('open-dialog')).toHaveCount(0);
});

for (const theme of ['light', 'dark'] as const) {
  test(`save, Drive and password dialogs fit a phone and are accessible (${theme}) @mobile`, async ({ page }) => {
    const drive = new FakeDrive();
    await start(page, drive);
    if (theme === 'dark') {
      await page.getByTestId('btn-more').click();
      await page.getByTestId('more-theme').click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    }
    const check = async (id: string) => {
      const box = (await page.getByTestId(id).boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
      expect(box.y + box.height).toBeLessThanOrEqual(844);
      expect(await page.getByTestId(id).evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      expect((await new AxeBuilder({ page }).include(`[data-testid="${id}"]`).analyze()).violations.map((v) => v.id)).toEqual([]);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${id}-${theme}-${Date.now()}.png` });
    };
    await page.getByTestId('btn-save').click();
    await page.getByTestId('save-protect').check();
    await check('save-dialog');
    await page.getByTestId('save-protect').uncheck();
    await page.getByTestId('save-drive').click();
    await expect(page.getByTestId('drive-signin')).toBeEnabled();
    await check('drive-dialog');
    await page.getByTestId('drive-signin').click();
    await saved(page);
    drive.addVersion(drive.backups()[0], Buffer.from('changed elsewhere'));
    await driveSave(page);
    await expect(page.getByTestId('drive-conflict')).toBeVisible();
    await check('drive-dialog');
    await page.getByTestId('drive-close').click();
    await page.getByTestId('btn-open').click();
    await page.getByTestId('open-drive').click();
    await expect(page.getByTestId('drive-files')).toBeVisible();
    await check('drive-dialog');
  });
}
