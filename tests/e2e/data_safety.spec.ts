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
      new Promise<{ keys: string[]; title: string; trees: string[] }>((resolve) => {
        const req = indexedDB.open('sambungdulur');
        req.onsuccess = () => {
          const t = req.result.transaction(['kv', 'media', 'docs']);
          const all = t.objectStore('docs').getAll();
          let title = '';
          let keys: string[] = [];
          t.objectStore('kv').get('active').onsuccess = (e) => {
            const uid = (e.target as IDBRequest).result;
            t.objectStore('docs').get(uid).onsuccess = (d) => (title = (d.target as IDBRequest).result?.title);
            t.objectStore('media').getAllKeys().onsuccess = (k) => (keys = (k.target as IDBRequest).result.map(String).filter((x: string) => x.startsWith(uid)));
          };
          t.oncomplete = () => {
            req.result.close();
            resolve({ keys, title, trees: all.result.map((d) => d.title).sort() });
          };
        };
      }),
  );
/** Changes when the open tree's oldest unsaved change was made, or until when its reminder sleeps. */
const setBackupTimes = (page: Page, patch: { unsavedSince?: number; snoozedUntil?: number }) =>
  page.evaluate(
    (p) =>
      new Promise<void>((resolve) => {
        const req = indexedDB.open('sambungdulur');
        req.onsuccess = () => {
          const t = req.result.transaction(['kv', 'trees'], 'readwrite');
          t.objectStore('kv').get('active').onsuccess = (e) => {
            const uid = (e.target as IDBRequest).result;
            t.objectStore('trees').get(uid).onsuccess = (i) => t.objectStore('trees').put({ ...(i.target as IDBRequest).result, ...p }, uid);
          };
          t.oncomplete = () => (req.result.close(), resolve());
        };
      }),
    patch,
  );
const row = (page: Page, title: string) => page.getByTestId('tree-row').filter({ hasText: title });

test('opening a file adds a tree; the one with unsaved changes stays, with its photo, and can be opened again', async ({ page }) => {
  await start(page);
  await open(page, 'Alpha');
  await addPhoto(page, 'Alpha');
  await page.getByTestId('tree-title').fill('Alpha edited');
  await open(page, 'Beta');
  await expect(page.getByTestId('status-chip')).not.toContainText('unsaved');
  await page.reload();
  await expect(card(page, 'Beta')).toHaveCount(1);
  await page.getByTestId('btn-open').click();
  // The untouched starter tree is not in the list.
  await expect(page.getByTestId('tree-row')).toHaveCount(2);
  await expect(row(page, 'Alpha edited')).toContainText('no backup of the latest changes');
  await expect(row(page, 'Beta')).toContainText('on screen now');
  await expect(page.getByTestId('restore-previous')).toHaveCount(0);
  await row(page, 'Alpha edited').getByTestId('tree-open').click();
  await expect(page.getByTestId('open-report')).toContainText('Opened: Alpha edited');
  await page.getByTestId('open-close').click();
  await expect(card(page, 'Alpha').locator('image')).toHaveCount(1);
  await expect(page.getByTestId('status-chip')).toContainText('unsaved');
});

test('opening a copy of a tree that is here asks what to do; Cancel changes nothing', async ({ page }) => {
  await start(page);
  await open(page, 'Alpha');
  await page.getByTestId('tree-title').fill('Alpha edited');
  await pick(page, 'Alpha');
  await expect(page.getByTestId('known-dialog')).toContainText('Alpha edited');
  await page.getByTestId('known-cancel').click();
  await expect(page.getByTestId('tree-row')).toHaveCount(1);
  await expect(page.getByTestId('tree-title')).toHaveValue('Alpha edited');

  // Separate: a second tree, and the first one is as it was.
  await page.getByTestId('open-file-input').setInputFiles(file('Alpha'));
  await page.getByTestId('known-separate').click();
  await expect(page.getByTestId('tree-row')).toHaveCount(2);
  await expect(row(page, 'Alpha (copy)')).toContainText('on screen now');
  await row(page, 'Alpha edited').getByTestId('tree-open').click();
  await expect(page.getByTestId('open-report')).toContainText('Alpha edited');

  // Replace: the file wins, and the replaced version changes places with it when restored.
  await page.getByTestId('open-file-input').setInputFiles(file('Alpha'));
  await page.getByTestId('known-replace').click();
  await expect(page.getByTestId('tree-title')).toHaveValue('Alpha');
  await expect(page.getByTestId('tree-row')).toHaveCount(2);
  await page.getByTestId('restore-previous').click();
  await expect(page.getByTestId('tree-title')).toHaveValue('Alpha edited');
  await page.getByTestId('restore-previous').click();
  await expect(page.getByTestId('tree-title')).toHaveValue('Alpha');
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

test('a deleted tree and its photo can be restored after a reload', async ({ page }) => {
  await start(page);
  await open(page, 'Alpha');
  await addPhoto(page, 'Alpha');
  await open(page, 'Beta');
  await page.getByTestId('btn-open').click();
  await row(page, 'Alpha').getByTestId('tree-delete').click();
  await expect(page.getByTestId('confirm-dialog')).toContainText('not in a backup file');
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByTestId('tree-row')).toHaveCount(1);
  await expect(card(page, 'Beta')).toHaveCount(1);
  await page.reload();
  await page.getByTestId('btn-open').click();
  await expect(page.getByTestId('restore-previous')).toContainText('2 people');
  await page.getByTestId('restore-previous').click();
  await expect(card(page, 'Alpha').locator('image')).toHaveCount(1);
  await expect(page.getByTestId('status-chip')).toContainText('unsaved');
  await expect(page.getByTestId('tree-row')).toHaveCount(2);
  await expect(page.getByTestId('restore-previous')).toHaveCount(0);

  // Deleting the tree on screen shows the other one; deleting the last one starts over.
  await row(page, 'Alpha').getByTestId('tree-delete').click();
  await page.getByTestId('confirm-ok').click();
  await expect(card(page, 'Beta')).toHaveCount(1);
  await row(page, 'Beta').getByTestId('tree-delete').click();
  await expect(page.getByTestId('confirm-dialog')).toContainText('takes the place of “Alpha”');
  await page.getByTestId('confirm-ok').click();
  await expect(card(page, 'Me')).not.toHaveCount(0);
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
  // Also after switching language, and after starting over once more.
  await page.getByTestId('btn-settings').click();
  await page.getByTestId('settings-menu').getByTestId('lang-select').selectOption('id');
  await expect(page.locator('html')).toHaveAttribute('lang', 'id');
  await page.keyboard.press('Escape');
  await page.getByTestId('btn-reset').click();
  await page.getByTestId('confirm-ok').click();
  await open(page, 'Beta');
  await page.getByTestId('btn-open').click();
  await expect(page.getByTestId('tree-row')).toHaveCount(1);
  await page.getByTestId('restore-previous').click();
  await expect(card(page, 'Alpha')).toHaveCount(1);
  await expect(page.getByTestId('tree-row')).toHaveCount(2);
});

test('a new tree joins the list without touching the others', async ({ page }) => {
  await start(page);
  await open(page, 'Alpha');
  await page.getByTestId('btn-open').click();
  await page.getByTestId('new-tree').click();
  await expect(card(page, 'Me')).not.toHaveCount(0);
  await page.getByTestId('open-close').click();
  await page.getByTestId('tree-title').fill('Mine');
  await expect.poll(async () => (await stored(page)).trees).toEqual(['Alpha', 'Mine']);
});

test('a tree that could not be read at start is not overwritten by the starter tree', async ({ page, context }) => {
  await start(page);
  await open(page, 'Alpha');
  await page.getByTestId('tree-title').fill('Precious');
  await expect.poll(async () => (await stored(page)).title).toBe('Precious');
  await page.addInitScript(() => {
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) {
      if (key === 'active' && !(window as unknown as { readable?: boolean }).readable) throw new DOMException('busy', 'UnknownError');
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
      if (value.title === 'Beta') throw new DOMException('full', 'QuotaExceededError');
      return put.call(this, value, key);
    };
  });
  await pick(page, 'Beta');
  await expect(page.getByTestId('open-error')).toContainText('your trees are unchanged');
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
  await setBackupTimes(page, { unsavedSince: Date.now() - 8 * DAY });
  await page.reload();
  await expect(page.getByTestId('backup-reminder')).toBeVisible();
  const violations = (await new AxeBuilder({ page }).include('[data-testid="backup-reminder"]').analyze()).violations;
  expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
  await page.getByTestId('backup-later').click();
  await page.reload();
  await expect(page.getByTestId('tree-title')).toHaveValue('Edited');
  await expect(page.getByTestId('backup-reminder')).toHaveCount(0);
  await setBackupTimes(page, { snoozedUntil: 1 });
  await page.reload();
  await page.getByTestId('backup-save').click();
  const [saved] = await Promise.all([page.waitForEvent('download'), page.getByTestId('save-download').click()]);
  expect(saved.suggestedFilename()).toBe('edited.sambung');
  await expect(page.getByTestId('backup-reminder')).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('tree-title')).toHaveValue('Edited');
  await expect(page.getByTestId('status-chip')).not.toContainText('unsaved');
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
  await open(page, 'Beta');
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
  await page.getByTestId('btn-save').click();
  await expect(page.getByTestId('save-nik')).toBeVisible();
  // The notice goes away by itself, so watch for it while the download runs.
  const [backup] = await Promise.all([
    page.waitForEvent('download'),
    expect(page.getByTestId('toast').filter({ hasText: 'contains NIK' })).toBeVisible(),
    page.getByTestId('save-download').click(),
  ]);
  expect(strFromU8(unzipSync(fs.readFileSync((await backup.path())!))['tree.json'])).toContain(NIK);
});

test('the reminder and the restore option fit a phone @mobile', async ({ page }) => {
  await start(page);
  await open(page, 'Alpha');
  await open(page, 'Beta');
  await page.getByTestId('btn-open').click();
  await row(page, 'Alpha').getByTestId('tree-delete').click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByTestId('restore-previous')).toBeVisible();
  await page.getByTestId('open-close').click();
  await page.getByTestId('tree-title').fill('Edited');
  await page.waitForTimeout(600);
  await setBackupTimes(page, { unsavedSince: Date.now() - 8 * DAY });
  await page.reload();
  await expect(page.getByTestId('backup-reminder')).toBeVisible();
  expect((await page.getByTestId('backup-later').boundingBox())!.width).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

// ---- Data from v1.1 (one tree, database version 1) ----

const V11_TREE = {
  title: 'Dari v1.1',
  persons: Object.fromEntries(['Kakek', 'Nenek', 'Bapak'].map((givenName, i) => [`I${i + 1}`, {
    id: `I${i + 1}`, givenName, surnameNow: '', surnameAtBirth: '', gender: i === 1 ? 'female' : 'male', birthDate: '', birthPlace: '', deceased: false,
    deathDate: '', profession: '', facts: '', photoId: i ? '' : 'U1',
  }])),
  families: { F1: { id: 'F1', partners: ['I1', 'I2'], children: ['I3'] } },
  order: ['I1', 'I2', 'I3'], familyOrder: ['F1'], focusId: 'I3', manual: { personDx: {}, familyDy: {} }, collapsed: {}, gallery: {}, compactCards: {},
  media: { U1: { id: 'U1', fileName: 'p.png', mime: 'image/png', sourcePath: '', available: true } }, origin: 'gedcom',
  settings: { ancestorGenerations: -1, descendantGenerations: -1 },
};
/** Fills this browser with what v1.1 leaves behind, without running v1.1. */
async function seedV11(page: Page, extra: object = {}) {
  await prefs(page);
  await page.route('**/seed.html', (route) => route.fulfill({ contentType: 'text/html', body: '<title>seed</title>' }));
  await page.goto('/seed.html');
  await page.evaluate(async (tree) => {
    const c = new OffscreenCanvas(40, 40);
    c.getContext('2d')!.fillRect(0, 0, 40, 40);
    const png = await c.convertToBlob({ type: 'image/png' });
    localStorage.setItem('sambungdulur.dirty', '1');
    localStorage.setItem('sambungdulur.unsavedSince', String(Date.now() - 8 * 24 * 60 * 60 * 1000));
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('sambungdulur', 1);
      req.onupgradeneeded = () => (req.result.createObjectStore('kv'), req.result.createObjectStore('media'));
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const t = req.result.transaction(['kv', 'media'], 'readwrite');
        t.objectStore('kv').put(tree, 'current');
        t.objectStore('kv').put({ doc: { ...tree, title: 'Pohon lama' , order: ['I1'], persons: { I1: tree.persons.I1 }, families: {}, familyOrder: [], focusId: 'I1' }, dirty: false, at: Date.now() }, 'previous');
        t.objectStore('media').put(png, 'U1');
        t.objectStore('media').put(png, 'prev/U1');
        t.oncomplete = () => (req.result.close(), resolve());
      };
    });
  }, { ...V11_TREE, ...extra });
}
const dbVersion = (page: Page) => page.evaluate(async () => (await indexedDB.databases()).find((d) => d.name === 'sambungdulur')?.version);

test('a tree from v1.1 moves over with its photo, backup reminder and recovery copy', async ({ page }) => {
  await seedV11(page);
  await page.goto('/');
  await expect(page.getByTestId('tree-title')).toHaveValue('Dari v1.1');
  await expect(card(page, 'Kakek').locator('image')).toHaveCount(1);
  await expect(page.getByTestId('status-chip')).toContainText('unsaved');
  await expect(page.getByTestId('backup-reminder')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('sambungdulur.dirty'))).toBeNull();
  expect(await stored(page)).toMatchObject({ trees: ['Dari v1.1'], keys: [expect.stringMatching(/^[0-9a-f]{32}\/U1$/)] });
  await page.getByTestId('btn-open').click();
  await expect(page.getByTestId('tree-row')).toHaveCount(1);
  await page.getByTestId('restore-previous').click();
  await expect(page.getByTestId('tree-title')).toHaveValue('Pohon lama');
  await expect(card(page, 'Kakek').locator('image')).toHaveCount(1);
  await expect(page.getByTestId('tree-row')).toHaveCount(2);
});

test('a GEDCOM tree from v1.1 keeps place of death, marriage and divorce through the move and an export', async ({ page }) => {
  await seedV11(page, {
    persons: { ...V11_TREE.persons, I1: { ...V11_TREE.persons.I1, deceased: true, deathDate: '2001' } },
    gedcomSource:
      '0 HEAD\n1 CHAR UTF-8\n0 @I1@ INDI\n1 NAME Kakek //\n1 SEX M\n1 DEAT\n2 DATE 2001\n2 PLAC Kediri\n1 FAMS @F1@\n0 @I2@ INDI\n1 NAME Nenek //\n1 SEX F\n1 FAMS @F1@\n' +
      '0 @I3@ INDI\n1 NAME Bapak //\n1 SEX M\n1 FAMC @F1@\n0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 CHIL @I3@\n1 MARR\n2 DATE 1975\n1 DIV\n2 DATE 1990\n0 TRLR\n',
  });
  await page.goto('/');
  await expect(page.getByTestId('tree-title')).toHaveValue('Dari v1.1');
  await page.getByTestId('btn-export').click();
  await page.getByTestId('export-kind-ged').click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-run').click()]);
  const out = fs.readFileSync((await dl.path())!, 'utf8');
  for (const kept of ['2 PLAC Kediri', '1 MARR\n2 DATE 1975', '1 DIV\n2 DATE 1990']) expect(out).toContain(kept);
});

test('undo right after changing trees leaves the title alone', async ({ page }) => {
  await prefs(page);
  await page.goto('/');
  await page.getByTestId('tree-title').fill('Ayah');
  await page.getByTestId('btn-open').click();
  await page.getByTestId('new-tree').click();
  await expect(page.getByTestId('open-report')).toBeVisible();
  await page.getByTestId('open-close').click();
  await page.getByTestId('tree-title').fill('Ibu');
  await page.getByTestId('tree-title').fill('Ibu dua');
  await page.getByTestId('btn-open').click();
  await row(page, 'Ayah').getByTestId('tree-open').click();
  await expect(page.getByTestId('tree-title')).toHaveValue('Ayah');
  await page.getByTestId('open-close').click();
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(300);
  await expect(page.getByTestId('tree-title')).toHaveValue('Ayah');
});

test('data from v1.1 is not moved while an old tab may still be writing it', async ({ page, context }) => {
  await seedV11(page);
  await page.evaluate(() => void navigator.locks.request('sambungdulur-writer', () => new Promise<void>((leave) => addEventListener('pagehide', () => leave()))));
  const second = await context.newPage();
  await prefs(second);
  await second.goto('/');
  await expect(second.getByTestId('other-tab')).toBeVisible();
  expect(await dbVersion(second)).toBe(1);
  // The old tab stores its last change, then closes.
  await page.evaluate(() => new Promise<void>((resolve) => {
    const req = indexedDB.open('sambungdulur', 1);
    req.onsuccess = () => {
      const t = req.result.transaction('kv', 'readwrite');
      t.objectStore('kv').get('current').onsuccess = (e) => t.objectStore('kv').put({ ...(e.target as IDBRequest).result, title: 'Suntingan terakhir' }, 'current');
      t.oncomplete = () => (req.result.close(), resolve());
    };
  }));
  await page.close();
  await expect(second.getByTestId('tree-title')).toHaveValue('Suntingan terakhir');
  expect(await dbVersion(second)).toBe(2);
});

test('when moving the v1.1 data fails, it stays as it was', async ({ page }) => {
  await seedV11(page);
  await page.addInitScript(() => {
    if (sessionStorage.getItem('fixed')) return;
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.name === 'media') throw new DOMException('full', 'QuotaExceededError');
      return put.call(this, value, key);
    };
  });
  await page.goto('/');
  await expect(page.getByTestId('message-dialog')).toContainText('could not be read');
  expect(await dbVersion(page)).toBe(1);
  await page.evaluate(() => sessionStorage.setItem('fixed', '1'));
  await page.reload();
  await expect(page.getByTestId('tree-title')).toHaveValue('Dari v1.1');
  await expect(card(page, 'Kakek').locator('image')).toHaveCount(1);
});
