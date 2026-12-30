import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import fs from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';

const NIK = '0000000000000001';
const tree = (name: string, extra = '') =>
  `0 HEAD\n1 CHAR UTF-8\n0 @I1@ INDI\n1 NAME ${name} /Demo/\n1 SEX M\n${extra}1 FAMS @F1@\n0 @I2@ INDI\n1 NAME Partner /Demo/\n1 SEX F\n1 FAMS @F1@\n0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n0 TRLR\n`;
const file = (name: string, extra = '') => ({ name: `${name}.ged`, mimeType: 'text/plain', buffer: Buffer.from(tree(name, extra)) });
const card = (page: Page, name: string) => page.locator('g.person', { hasText: name });
const DAY = 24 * 60 * 60 * 1000;

async function prefs(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('sambungdulur.lang', 'en');
    localStorage.setItem('sambungdulur.onboarded', '1');
  });
}
async function start(page: Page) {
  await prefs(page);
  await page.goto('/');
  await expect(card(page, 'Me')).not.toHaveCount(0);
}
async function pick(page: Page, name: string, extra = '') {
  await page.getByTestId('btn-open').click();
  await page.getByTestId('open-file-input').setInputFiles(file(name, extra));
}
async function open(page: Page, name: string, extra = '') {
  await pick(page, name, extra);
  await expect(page.getByTestId('open-report')).toBeVisible();
  await page.getByTestId('open-close').click();
  await expect(card(page, name)).toHaveCount(1);
}
/** Photo of the tree's first person, so recovery is checked with media too. */
async function addPhoto(page: Page, name: string, colour = '#c2410c') {
  const png = await page.evaluate(async (fill) => {
    const c = new OffscreenCanvas(600, 600);
    const g = c.getContext('2d')!;
    g.fillStyle = fill;
    g.fillRect(0, 0, 600, 600);
    return [...new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer())];
  }, colour);
  await card(page, name).first().click();
  await page.getByTestId('tab-image').click();
  await page.getByTestId('upload-image').setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: Buffer.from(png) });
  await page.getByTestId('crop-apply').click();
  await expect(card(page, name).locator('image')).toHaveCount(1);
}
const stored = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<{ keys: string[]; title: string }>((resolve) => {
        const req = indexedDB.open('sambungdulur');
        req.onsuccess = () => {
          const t = req.result.transaction(['kv', 'media']);
          const keys = t.objectStore('media').getAllKeys();
          const doc = t.objectStore('kv').get('current');
          t.oncomplete = () => {
            req.result.close();
            resolve({ keys: keys.result.map(String), title: doc.result?.title });
          };
        };
      }),
  );

test('opening over unsaved changes asks first; Cancel changes nothing', async ({ page }) => {
  await start(page);
  await open(page, 'Alpha');
  await page.getByTestId('tree-title').fill('Alpha edited');
  await pick(page, 'Beta');
  await expect(page.getByTestId('confirm-dialog')).toContainText('not saved to a file');
  await page.getByTestId('confirm-cancel').click();
  await expect(page.getByTestId('open-report')).toHaveCount(0);
  await page.getByTestId('open-close').click();
  await expect(card(page, 'Alpha')).toHaveCount(1);
  await pick(page, 'Beta');
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByTestId('open-report')).toBeVisible();
  await expect(card(page, 'Beta')).toHaveCount(1);
});

test('unsaved changes are still known after a reload', async ({ page }) => {
  await start(page);
  await page.getByTestId('tree-title').fill('Edited');
  await expect(page.getByTestId('status-chip')).toContainText('unsaved');
  await page.waitForTimeout(600);
  await page.reload();
  await expect(page.getByTestId('tree-title')).toHaveValue('Edited');
  await expect(page.getByTestId('status-chip')).toContainText('unsaved');
});

test('undoing a change that was already stored is stored too', async ({ page }) => {
  await start(page);
  await open(page, 'Alpha');
  await page.getByTestId('tree-title').fill('First');
  await expect.poll(async () => (await stored(page)).title).toBe('First');
  await page.reload();
  await expect(page.getByTestId('tree-title')).toHaveValue('First');
  await page.getByTestId('tree-title').fill('Second');
  await expect.poll(async () => (await stored(page)).title).toBe('Second');
  await page.getByTestId('tree-canvas').focus();
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('tree-title')).toHaveValue('First');
  await expect.poll(async () => (await stored(page)).title).toBe('First');
});

test('the previous tree and its photo can be restored after a reload, and restoring can be reversed', async ({ page }) => {
  await start(page);
  await open(page, 'Alpha');
  await addPhoto(page, 'Alpha');
  await pick(page, 'Beta');
  await page.getByTestId('confirm-ok').click();
  await expect(card(page, 'Beta')).toHaveCount(1);
  await page.reload();
  await expect(card(page, 'Beta')).toHaveCount(1);
  await page.getByTestId('btn-open').click();
  await expect(page.getByTestId('restore-previous')).toContainText('2 people');
  await page.getByTestId('restore-previous').click();
  await expect(card(page, 'Alpha').locator('image')).toHaveCount(1);
  await expect(page.getByTestId('status-chip')).toContainText('unsaved');
  await page.getByTestId('restore-previous').click();
  await expect(card(page, 'Beta')).toHaveCount(1);
});

test('starting over offers to restore; the untouched starter tree never replaces a recovery copy', async ({ page }) => {
  await start(page);
  await page.getByTestId('btn-open').click();
  await expect(page.getByTestId('open-close')).toBeVisible();
  await expect(page.getByTestId('restore-previous')).toHaveCount(0);
  await page.getByTestId('open-close').click();
  await open(page, 'Alpha');
  await page.getByTestId('btn-reset').click();
  await page.getByTestId('confirm-ok').click();
  await expect(card(page, 'Alpha')).toHaveCount(0);
  await expect(page.getByTestId('toast-action')).toHaveText('Restore');
  await open(page, 'Beta');
  await page.getByTestId('btn-open').click();
  await page.getByTestId('restore-previous').click();
  await expect(card(page, 'Alpha')).toHaveCount(1);
});

test('the untouched starter tree is still recognised after switching language', async ({ page }) => {
  await start(page);
  await open(page, 'Alpha');
  await page.getByTestId('btn-reset').click();
  await page.getByTestId('confirm-ok').click();
  await expect(card(page, 'Alpha')).toHaveCount(0);
  await page.getByTestId('btn-settings').click();
  await page.getByTestId('settings-menu').getByTestId('lang-select').selectOption('id');
  await expect(page.locator('html')).toHaveAttribute('lang', 'id');
  await page.keyboard.press('Escape');
  await open(page, 'Beta');
  await page.getByTestId('btn-open').click();
  await page.getByTestId('restore-previous').click();
  await expect(card(page, 'Alpha')).toHaveCount(1);
});

test('a tree that could not be read at start is not overwritten by the starter tree', async ({ page, context }) => {
  await start(page);
  await open(page, 'Alpha');
  await page.getByTestId('tree-title').fill('Precious');
  await expect.poll(async () => (await stored(page)).title).toBe('Precious');
  await page.addInitScript(() => {
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) {
      if (key === 'current' && !(window as unknown as { readable?: boolean }).readable) throw new DOMException('busy', 'UnknownError');
      return get.call(this, key);
    };
  });
  await page.reload();
  await expect(page.getByTestId('message-dialog')).toContainText('could not be read');
  // Changing only how the tree looks must not store the starter tree either.
  await page.getByTestId('message-ok').click();
  await page.getByTestId('tree-canvas').focus();
  await page.keyboard.press('Control+Shift+L');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.waitForTimeout(1000); // longer than the autosave delay
  await page.evaluate(() => ((window as unknown as { readable: boolean }).readable = true));
  expect((await stored(page)).title).toBe('Precious');
  // Nor when another tab takes over, which makes this one store what it has.
  const second = await context.newPage();
  await prefs(second);
  await second.goto('/');
  await second.getByTestId('take-over').click();
  await expect(second.getByTestId('other-tab')).toHaveCount(0);
  await expect(page.getByTestId('other-tab')).toBeVisible();
  expect((await stored(second)).title).toBe('Precious');
  await expect(second.getByTestId('tree-title')).toHaveValue('Precious');
  await expect(second.getByTestId('status-chip')).toContainText('unsaved');
});

test('a failure while opening leaves the tree and its photos untouched', async ({ page }) => {
  await start(page);
  await open(page, 'Alpha');
  await addPhoto(page, 'Alpha');
  await page.waitForTimeout(600);
  const before = await stored(page);
  expect(before.keys).toHaveLength(1);
  // The last write of the replacement fails, after the old photos were already removed inside the transaction.
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value: { title?: string }, key?: IDBValidKey) {
      if (key === 'current' && value.title === 'Beta') throw new DOMException('full', 'QuotaExceededError');
      return put.call(this, value, key);
    };
  });
  await pick(page, 'Beta');
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByTestId('open-error')).toContainText('your tree is unchanged');
  await page.getByTestId('open-close').click();
  await expect(card(page, 'Alpha').locator('image')).toHaveCount(1);
  expect(await stored(page)).toEqual(before);
  await page.reload();
  await expect(card(page, 'Alpha').locator('image')).toHaveCount(1);
});

test('the browser is asked to keep the data only after the first change', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { asked: number }).asked = 0;
    navigator.storage.persist = async () => ((window as unknown as { asked: number }).asked++, true);
  });
  await start(page);
  const asked = () => page.evaluate(() => (window as unknown as { asked: number }).asked);
  await page.waitForTimeout(300);
  expect(await asked()).toBe(0);
  await page.getByTestId('tree-title').fill('Edited');
  await expect.poll(asked).toBe(1);
});

test('a week of unsaved changes brings a backup reminder that can be snoozed or acted on', async ({ page }) => {
  await start(page);
  await page.getByTestId('tree-title').fill('Edited');
  await page.waitForTimeout(600);
  await expect(page.getByTestId('backup-reminder')).toHaveCount(0);
  await page.evaluate((ms) => localStorage.setItem('sambungdulur.unsavedSince', String(Date.now() - ms)), 8 * DAY);
  await page.reload();
  await expect(page.getByTestId('backup-reminder')).toBeVisible();
  const violations = (await new AxeBuilder({ page }).include('[data-testid="backup-reminder"]').analyze()).violations;
  expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
  await page.getByTestId('backup-later').click();
  await page.reload();
  await expect(page.getByTestId('tree-title')).toHaveValue('Edited');
  await expect(page.getByTestId('backup-reminder')).toHaveCount(0);
  await page.evaluate(() => localStorage.setItem('sambungdulur.backupSnooze', '1'));
  await page.reload();
  const [saved] = await Promise.all([page.waitForEvent('download'), page.getByTestId('backup-save').click()]);
  expect(saved.suggestedFilename()).toBe('edited.sambung');
  await expect(page.getByTestId('backup-reminder')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('sambungdulur.unsavedSince'))).toBeNull();
});

test('two tabs never overwrite each other: the second waits, takes over with the latest tree, and gives back', async ({ page, context }) => {
  await start(page);
  await open(page, 'Alpha');
  const second = await context.newPage();
  await prefs(second);
  await second.goto('/');
  await expect(second.getByTestId('other-tab')).toBeVisible();
  await second.keyboard.press('Escape');
  await expect(second.getByTestId('other-tab')).toBeVisible();
  // Typed right before the switch, so the autosave has not run yet.
  await page.getByTestId('tree-title').fill('From the first tab');
  await second.getByTestId('take-over').click();
  await expect(second.getByTestId('other-tab')).toHaveCount(0);
  await expect(second.getByTestId('tree-title')).toHaveValue('From the first tab');
  await expect(page.getByTestId('other-tab')).toBeVisible();
  await second.getByTestId('tree-title').fill('From the second tab');
  await second.waitForTimeout(700);
  expect((await stored(second)).title).toBe('From the second tab');
  // Closing the writer hands the tree to the waiting tab, up to date.
  await second.close();
  await expect(page.getByTestId('other-tab')).toHaveCount(0);
  await expect(page.getByTestId('tree-title')).toHaveValue('From the second tab');
});

test('taking over shows the photos of the tree the other tab opened', async ({ page, context }) => {
  await start(page);
  await open(page, 'Alpha');
  await addPhoto(page, 'Alpha');
  const second = await context.newPage();
  await prefs(second);
  await second.goto('/');
  const colour = (p: Page) =>
    p.locator('g.person image').first().evaluate(async (el) => {
      const bitmap = await createImageBitmap(await (await fetch(el.getAttribute('href')!)).blob());
      const g = new OffscreenCanvas(1, 1).getContext('2d')!;
      g.drawImage(bitmap, 0, 0, 1, 1);
      return g.getImageData(0, 0, 1, 1).data[0] > 128 ? 'red' : 'blue';
    }).catch(() => 'not ready'); // the photo's URL is replaced while the tab reloads its photos
  await expect(second.getByTestId('other-tab')).toBeVisible();
  await expect.poll(() => colour(second)).toBe('red');
  // Another tree's first photo gets the same id as the first photo of this one.
  await pick(page, 'Beta');
  await page.getByTestId('confirm-ok').click();
  await expect(card(page, 'Beta')).toHaveCount(1);
  await page.getByTestId('open-close').click();
  await addPhoto(page, 'Beta', '#0000ff');
  await expect.poll(() => colour(page)).toBe('blue');
  await second.getByTestId('take-over').click();
  await expect.poll(() => colour(second)).toBe('blue');
});

test('exports leave NIK out unless chosen; the backup keeps it and says so', async ({ page }) => {
  await start(page);
  await open(page, 'Alpha', `1 _NIK ${NIK}\n`);
  const exported = async (kind: 'ged' | 'sambung', includePrivate: boolean) => {
    await page.getByTestId('btn-export').click();
    await page.getByTestId(`export-kind-${kind}`).click();
    if (includePrivate) await page.getByTestId('export-private').check();
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-run').click()]);
    const bytes = fs.readFileSync((await dl.path())!);
    const text = kind === 'ged' ? bytes.toString() : Object.values(unzipSync(bytes)).map((f) => strFromU8(f)).join('');
    return { name: dl.suggestedFilename(), text };
  };
  const ged = await exported('ged', false);
  expect(ged.text).toBe(tree('Alpha'));
  expect((await exported('ged', true)).text).toContain(NIK);
  const copy = await exported('sambung', false);
  expect(copy.name).toBe('alpha-share.sambung');
  expect(copy.text).toContain('Alpha');
  expect(copy.text).not.toContain(NIK);
  const full = await exported('sambung', true);
  expect(full.name).toBe('alpha.sambung');
  expect(full.text).toContain(NIK);
  // The notice goes away by itself, so watch for it while the download runs.
  const [backup] = await Promise.all([
    page.waitForEvent('download'),
    expect(page.getByTestId('toast').filter({ hasText: 'contains NIK' })).toBeVisible(),
    page.getByTestId('btn-save').click(),
  ]);
  expect(strFromU8(unzipSync(fs.readFileSync((await backup.path())!))['tree.json'])).toContain(NIK);
});

test('the reminder and the restore option fit a phone @mobile', async ({ page }) => {
  await start(page);
  await open(page, 'Alpha');
  await page.getByTestId('btn-open').click();
  await page.getByTestId('open-file-input').setInputFiles(file('Beta'));
  await expect(page.getByTestId('restore-previous')).toBeVisible();
  await page.getByTestId('open-close').click();
  await page.getByTestId('tree-title').fill('Edited');
  await page.waitForTimeout(600);
  await page.evaluate((ms) => localStorage.setItem('sambungdulur.unsavedSince', String(Date.now() - ms)), 8 * DAY);
  await page.reload();
  await expect(page.getByTestId('backup-reminder')).toBeVisible();
  expect((await page.getByTestId('backup-later').boundingBox())!.width).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});
