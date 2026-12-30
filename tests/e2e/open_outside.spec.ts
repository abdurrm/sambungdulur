import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';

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
      const launch = { targetURL, files: files.map((f) => ({ getFile: async () => { if (f.broken) throw new DOMException('gone', 'NotFoundError'); return new File([f.text], f.name); } })) };
      if (consumer) consumer(launch);
      else waiting.push(launch);
    };
  });
  await page.goto('/');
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
  await expect(page.getByText('Berkas dibuka setelah jendela ini ditutup.').first()).toBeVisible();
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
