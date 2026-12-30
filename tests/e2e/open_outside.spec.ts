import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import { strToU8, zipSync } from 'fflate';

// The operating system hands files to an installed app through `launchQueue`. A test cannot open the app
// from a file manager, so it plays the operating system's part.
declare global {
  interface Window { openOutside(files: { name: string; text: string; broken?: boolean }[], targetURL?: string): void }
}

const ged = fs.readFileSync('tests/fixtures/synthetic.ged', 'utf8');

async function start(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('sambungdulur.lang', 'id');
    localStorage.setItem('sambungdulur.onboarded', '1');
    let consumer: ((launch: unknown) => void) | undefined;
    const waiting: unknown[] = [];
    Object.defineProperty(window, 'launchQueue', {
      value: { setConsumer(next: typeof consumer) { consumer = next; waiting.splice(0).forEach((x) => next!(x)); } },
    });
    window.openOutside = (files, targetURL = location.href) => {
      const launch = { targetURL, files: files.map((f) => ({ getFile: async () => { if (f.broken) throw new DOMException('gone', 'NotFoundError'); return new File([f.text], f.name, { lastModified: 1 }); } })) };
      if (consumer) consumer(launch);
      else waiting.push(launch);
    };
  });
  await page.goto('/');
}

/** The tree glides to the centre when it opens; a click during that can miss its card. */
async function editFirst(page: Page) {
  await expect(async () => {
    await page.locator('g.person').first().locator('.card-bg').click({ force: true });
    await expect(page.getByTestId('edit-person')).toBeVisible({ timeout: 1500 });
  }).toPass();
  await page.getByTestId('edit-person').click();
}

test('a file opened from outside is read in the Open window', async ({ page }) => {
  await start(page);
  await page.evaluate((text) => window.openOutside([{ name: 'keluarga.ged', text }]), ged);
  await expect(page.getByTestId('open-report')).toBeVisible();
  // The untouched example tree makes room for it.
  await expect(page.getByTestId('tree-row')).toHaveCount(1);
  // Again while the window is still open: read again, not ignored.
  await page.evaluate(() => window.openOutside([{ name: 'bukan.ged', text: 'bukan silsilah' }]));
  await expect(page.getByTestId('open-error')).toBeVisible();
  await expect(page.getByTestId('tree-row')).toHaveCount(1);
});

test('a file that opened the app waits until the tree is loaded @mobile', async ({ page }) => {
  await start(page);
  await page.addInitScript((text) => window.openOutside([{ name: 'keluarga.ged', text }]), ged);
  await page.reload();
  await expect(page.getByTestId('open-report')).toBeVisible();
});

test('a file opened from outside does not interrupt other work', async ({ page }) => {
  await start(page);
  await page.getByTestId('btn-save').click();
  await expect(page.getByTestId('save-dialog')).toBeVisible();
  await page.evaluate((text) => window.openOutside([{ name: 'keluarga.ged', text }]), ged);
  await expect(page.getByText('Berkas dibuka setelah Anda selesai di sini.').first()).toBeVisible();
  await expect(page.getByTestId('save-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('open-report')).toBeVisible();
});

test('a file that is no longer there gives a message', async ({ page }) => {
  await start(page);
  await expect(page.getByTestId('tree-canvas')).toBeVisible();
  await page.evaluate(() => window.openOutside([{ name: 'hilang.sambung', text: '', broken: true }]));
  await expect(page.getByText('Berkas tidak bisa dibaca.').first()).toBeVisible();
  await expect(page.getByTestId('open-dialog')).toHaveCount(0);
});

test('an invitation link opened while the app runs does not load it again', async ({ page }) => {
  await start(page);
  await expect(page.getByTestId('tree-canvas')).toBeVisible();
  await page.evaluate(() => {
    document.body.dataset.same = '1';
    window.openOutside([], location.origin + '/#bersama=salah');
  });
  await expect(page.getByText('Ini bukan tautan undangan SambungDulur.')).toBeVisible();
  await expect(page.locator('body[data-same]')).toHaveCount(1);
});

test('the invitation link that started the app is asked about once', async ({ page }) => {
  await start(page);
  await page.goto('about:blank');
  await page.goto('/#bersama=salah');
  const message = page.getByText('Ini bukan tautan undangan SambungDulur.');
  await expect(message).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(message).toHaveCount(0);
  // The browser may report the launch only after the page has read its own address.
  const launch = () => page.evaluate(() => window.openOutside([], performance.getEntriesByType('navigation')[0].name));
  await launch();
  await page.waitForTimeout(500);
  await expect(message).toHaveCount(0);
  // The same link once more is a new request.
  await launch();
  await expect(message).toBeVisible();
});

// Chrome on computers hands the last launch over again when the page is reloaded.
test('a reload does not open the same file again', async ({ page }) => {
  await start(page);
  await expect(page.getByTestId('tree-canvas')).toBeVisible();
  await page.evaluate((text) => window.openOutside([{ name: 'keluarga.ged', text }]), ged);
  await expect(page.getByTestId('open-report')).toBeVisible();
  await page.getByTestId('open-close').click();
  await page.addInitScript((text) => window.openOutside([{ name: 'keluarga.ged', text }]), ged);
  await page.reload();
  await expect(page.getByTestId('tree-canvas')).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.getByTestId('open-dialog')).toHaveCount(0);
  // Opened by hand once more, it is a new request.
  await page.evaluate((text) => window.openOutside([{ name: 'keluarga.ged', text }]), ged);
  await expect(page.getByTestId('known-dialog')).toBeVisible();
});

test('a second file waits for the question about the first one', async ({ page }) => {
  await start(page);
  await expect(page.getByTestId('tree-canvas')).toBeVisible();
  await page.evaluate((text) => window.openOutside([{ name: 'keluarga.ged', text }]), ged);
  await expect(page.getByTestId('open-report')).toBeVisible();
  await page.evaluate((text) => window.openOutside([{ name: 'keluarga.ged', text }]), ged);
  await expect(page.getByTestId('known-dialog')).toBeVisible();
  await page.evaluate(() => window.openOutside([{ name: 'bukan.ged', text: 'bukan silsilah' }]));
  await expect(page.getByText('Berkas dibuka setelah Anda selesai di sini.').first()).toBeVisible();
  await expect(page.getByTestId('known-dialog')).toBeVisible();
  await page.getByTestId('known-cancel').click();
  await page.getByTestId('open-close').click();
  await expect(page.getByTestId('open-error')).toContainText('bukan.ged');
});

test('a file waits for an invitation, and for cards that are being moved', async ({ page }) => {
  await start(page);
  await expect(page.getByTestId('tree-canvas')).toBeVisible();
  const invitation = `/#bersama=${'a'.repeat(33)}.${'b'.repeat(22)}`;
  await page.evaluate((link) => window.openOutside([], location.origin + link), invitation);
  await expect(page.getByTestId('helper-dialog')).toBeVisible();
  await page.evaluate((text) => window.openOutside([{ name: 'keluarga.ged', text }]), ged);
  await expect(page.getByText('Berkas dibuka setelah Anda selesai di sini.').first()).toBeVisible();
  await expect(page.getByTestId('helper-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('open-report')).toBeVisible();
  await page.getByTestId('open-close').click();

  await page.evaluate(() => localStorage.setItem('sambungdulur.manualInfoSeen', '1'));
  await page.getByTestId('btn-manual').click();
  await page.evaluate(() => window.openOutside([{ name: 'bukan.ged', text: 'bukan silsilah' }]));
  await page.waitForTimeout(500);
  await expect(page.getByTestId('open-dialog')).toHaveCount(0);
  await page.getByTestId('btn-manual').click();
  await expect(page.getByTestId('open-error')).toContainText('bukan.ged');
});

test('a link to another page of the site can still be opened', async ({ page }) => {
  await start(page);
  await expect(page.getByTestId('tree-canvas')).toBeVisible();
  await page.evaluate(() => window.openOutside([], location.origin + '/privasi.html'));
  await expect(page.getByTestId('toast')).toContainText('halaman lain');
  await page.getByTestId('toast').getByRole('button', { name: 'Buka' }).click();
  await expect(page).toHaveURL(/privasi\.html$/);
});

test('one unreadable file does not keep the others from opening; an archive without people is refused', async ({ page }) => {
  await start(page);
  await expect(page.getByTestId('tree-canvas')).toBeVisible();
  await page.evaluate((text) => window.openOutside([{ name: 'hilang.ged', text: '', broken: true }, { name: 'keluarga.ged', text }]), ged);
  await expect(page.getByText('Berkas tidak bisa dibaca.').first()).toBeVisible();
  await expect(page.getByTestId('open-report')).toBeVisible();
  const buffer = Buffer.from(zipSync({ 'kosong.ged': strToU8('0 HEAD\n0 TRLR\n') }));
  await page.getByTestId('open-file-input').setInputFiles({ name: 'kosong.zip', mimeType: 'application/zip', buffer });
  await expect(page.getByTestId('open-error')).toContainText('kosong.zip');
  await expect(page.getByTestId('tree-row')).toHaveCount(1);
});

test('two files opened in the same moment are both read', async ({ page }) => {
  await start(page);
  await expect(page.getByTestId('tree-canvas')).toBeVisible();
  await page.evaluate((text) => {
    window.openOutside([{ name: 'keluarga.ged', text }]);
    window.openOutside([{ name: 'bukan.ged', text: 'bukan silsilah' }]);
  }, ged);
  await expect(page.getByTestId('open-report')).toBeVisible();
  await page.getByTestId('open-close').click();
  await expect(page.getByTestId('open-error')).toContainText('bukan.ged');
  await page.getByTestId('open-close').click();
  // Nothing is left waiting, and the next file opens at once.
  await expect(page.getByTestId('open-dialog')).toHaveCount(0);
  await page.evaluate(() => window.openOutside([{ name: 'lain.ged', text: 'bukan silsilah' }]));
  await expect(page.getByTestId('open-error')).toContainText('lain.ged');
});

test('a file waits for an invitation that waits for unsaved data', async ({ page }) => {
  await start(page);
  await editFirst(page);
  await page.getByTestId('f-given').fill('Berubah');
  await page.evaluate((link) => window.openOutside([], location.origin + link), `/#bersama=${'a'.repeat(33)}.${'b'.repeat(22)}`);
  await expect(page.getByTestId('unsaved-dialog')).toBeVisible();
  await page.evaluate((text) => window.openOutside([{ name: 'keluarga.ged', text }]), ged);
  await expect(page.getByText('Berkas dibuka setelah Anda selesai di sini.').first()).toBeVisible();
  await page.getByTestId('unsaved-save').click();
  await expect(page.getByTestId('helper-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('open-report')).toBeVisible();
});

test('a file whose question about unsaved data is cancelled does not hold up the next one', async ({ page }) => {
  await start(page);
  await editFirst(page);
  await page.getByTestId('f-given').fill('Berubah');
  await page.evaluate((text) => window.openOutside([{ name: 'keluarga.ged', text }]), ged);
  await page.getByTestId('unsaved-dialog').waitFor();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('unsaved-dialog')).toHaveCount(0);
  await page.evaluate(() => window.openOutside([{ name: 'bukan.ged', text: 'bukan silsilah' }]));
  await page.getByTestId('unsaved-save').click();
  await expect(page.getByTestId('open-error')).toContainText('bukan.ged');
});
