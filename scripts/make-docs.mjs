// Generates the screenshots used in docs/PANDUAN.md.
// Drives the production build (vite preview on :4173) with the locally installed Edge,
// using only synthetic data (docs/demo/keluarga-contoh.ged and a generated avatar).
// Numbered markers are drawn into the page just before each capture, so the PNGs carry
// the same annotations the guide describes.
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { FakeDrive } from '../tests/e2e/fakeDrive.ts';

const root = process.cwd();
const IMG = path.join(root, 'docs/img');
const DEMO = path.join(root, 'docs/demo');
const BASE = process.env.BASE_URL || 'http://127.0.0.1:4173/';
fs.mkdirSync(IMG, { recursive: true });
fs.mkdirSync(DEMO, { recursive: true });

const browser = await chromium.launch({ channel: 'msedge' });
let missing = 0;
/** Each part uses its own browser context, so they run at the same time. */
const parts = [];

async function newPage(opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 }, acceptDownloads: true, ...opts });
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(BASE);
  await page.evaluate(async () => {
    localStorage.clear();
    localStorage.setItem('sambungdulur.onboarded', '1'); // first-visit tips would cover the canvas
    await new Promise((r) => {
      const q = indexedDB.deleteDatabase('sambungdulur');
      q.onsuccess = q.onerror = q.onblocked = () => r();
    });
  });
  await page.reload();
  await page.getByTestId('tree-canvas').waitFor();
  await page.waitForTimeout(500);
  return { ctx, page };
}

/** Draws numbered markers + outlines over the given locators, captures, then removes them. */
async function shot(page, name, marks = [], opts = {}) {
  const boxes = [];
  for (const m of marks) {
    const b = await m.loc.first().boundingBox();
    if (!b) {
      console.warn(`  ! no box for marker ${m.n} in ${name}`);
      missing++;
      continue;
    }
    boxes.push({ n: m.n, pos: m.pos || 'tl', outline: m.outline !== false, ...b });
  }
  await page.evaluate((boxes) => {
    const layer = document.createElement('div');
    layer.id = 'sd-annotations';
    layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647';
    for (const b of boxes) {
      if (b.outline) {
        const o = document.createElement('div');
        o.style.cssText = `position:absolute;left:${b.x - 3}px;top:${b.y - 3}px;width:${b.width + 6}px;height:${b.height + 6}px;border:2.5px solid #e11d48;border-radius:10px;box-shadow:0 0 0 2px rgba(255,255,255,.85)`;
        layer.appendChild(o);
      }
      const c = document.createElement('div');
      const left = b.pos === 'tr' ? b.x + b.width - 14 : b.pos === 'tc' ? b.x + b.width / 2 - 13 : b.pos === 'bl' ? b.x - 13 : b.x - 13;
      const top = b.pos === 'bl' ? b.y + b.height - 13 : b.y - 13;
      c.textContent = String(b.n);
      c.style.cssText = `position:absolute;left:${left}px;top:${top}px;width:26px;height:26px;border-radius:50%;background:#e11d48;color:#fff;font:700 14px/26px system-ui,sans-serif;text-align:center;box-shadow:0 0 0 2px #fff,0 2px 6px rgba(0,0,0,.35)`;
      layer.appendChild(c);
    }
    document.body.appendChild(layer);
  }, boxes);
  await page.screenshot({ path: path.join(IMG, `${name}.png`), ...opts });
  await page.evaluate(() => document.getElementById('sd-annotations')?.remove());
  console.log('shot', name);
}

const card = (page, name) => page.locator('g.person', { hasText: name }).first();
const tid = (page, id) => page.getByTestId(id);
/** A synthetic landscape "kampung" picture for the canvas background (generated, no real photo). */
async function makeLandscape(page, file) {
  const b64 = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 1600;
    c.height = 1000;
    const x = c.getContext('2d');
    const sky = x.createLinearGradient(0, 0, 0, 1000);
    sky.addColorStop(0, '#9cc4e4');
    sky.addColorStop(0.55, '#f3e3cf');
    sky.addColorStop(1, '#7c9a5b');
    x.fillStyle = sky;
    x.fillRect(0, 0, 1600, 1000);
    x.fillStyle = '#4f6b3a';
    x.beginPath();
    x.moveTo(0, 700);
    x.quadraticCurveTo(400, 520, 800, 660);
    x.quadraticCurveTo(1200, 560, 1600, 640);
    x.lineTo(1600, 1000);
    x.lineTo(0, 1000);
    x.fill();
    x.fillStyle = '#b45309';
    for (let i = 0; i < 6; i++) x.fillRect(220 + i * 210, 690 + (i % 2) * 20, 90, 60);
    return c.toDataURL('image/jpeg', 0.9).split(',')[1];
  });
  fs.writeFileSync(file, Buffer.from(b64, 'base64'));
}
async function pickCard(page, name) {
  // Top edge, away from the ⋯ button (top-left) and the branch toggle (top-right) of a selected card.
  await card(page, name).locator('.card-bg').click({ position: { x: 70, y: 12 }, force: true });
  await page.waitForTimeout(250);
}
async function importDemo(page) {
  await tid(page, 'btn-open').click();
  await tid(page, 'open-file-input').setInputFiles(path.join(DEMO, 'keluarga-contoh.ged'));
  await tid(page, 'open-report').waitFor();
}

// A synthetic avatar (no real photo): gradient + initials, generated in the browser.
async function makeAvatar(page, file) {
  const b64 = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 600;
    const x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, 600, 600);
    g.addColorStop(0, '#38bdf8');
    g.addColorStop(1, '#6366f1');
    x.fillStyle = g;
    x.fillRect(0, 0, 600, 600);
    x.fillStyle = 'rgba(255,255,255,.9)';
    x.beginPath();
    x.arc(300, 235, 95, 0, Math.PI * 2);
    x.fill();
    x.beginPath();
    x.ellipse(300, 520, 190, 150, 0, Math.PI, 0);
    x.fill();
    return c.toDataURL('image/png').split(',')[1];
  });
  fs.writeFileSync(file, Buffer.from(b64, 'base64'));
}

// ---------------------------------------------------------------------------
// Part A: starter tree
// ---------------------------------------------------------------------------
parts.push(async () => {
  const { ctx, page } = await newPage();
  await shot(page, '01-ikhtisar', [
    { loc: tid(page, 'editor-popup'), n: 1 },
    { loc: tid(page, 'btn-open'), n: 2 },
    { loc: tid(page, 'btn-save'), n: 3 },
    { loc: tid(page, 'btn-export'), n: 4 },
    { loc: tid(page, 'btn-search'), n: 5 },
    { loc: tid(page, 'gen-control'), n: 6 },
    { loc: tid(page, 'btn-settings'), n: 7 },
    { loc: tid(page, 'btn-manual'), n: 8 },
    { loc: card(page, 'Saya'), n: 9 },
    { loc: page.locator('.zoom-controls'), n: 10, pos: 'tl' },
    { loc: tid(page, 'btn-help'), n: 11 },
    { loc: tid(page, 'btn-share'), n: 12, pos: 'bl' },
  ]);

  // Edit person
  await tid(page, 'edit-person').click();
  await tid(page, 'f-given').fill('Dimas');
  await tid(page, 'f-surname-now').fill('Santoso');
  await tid(page, 'f-dob-day').selectOption('14');
  await tid(page, 'f-dob-month').selectOption('2');
  await tid(page, 'f-dob-year').selectOption('1985');
  await shot(page, '02-ubah-data', [
    { loc: tid(page, 'tab-personal'), n: 1 },
    { loc: tid(page, 'f-given'), n: 2 },
    { loc: tid(page, 'f-surname-now'), n: 3 },
    { loc: tid(page, 'f-gender-male'), n: 4 },
    { loc: tid(page, 'f-dob-day'), n: 5 },
    { loc: tid(page, 'f-deceased'), n: 6 },
    { loc: tid(page, 'f-save'), n: 7 },
  ]);
  await tid(page, 'tab-biography').click();
  await tid(page, 'f-place').fill('Indonesia');
  await tid(page, 'f-profession').fill('Arsitek');
  await tid(page, 'f-facts').fill('Gemar mendaki gunung dan memotret.');
  await shot(page, '03-ubah-biografi', [
    { loc: tid(page, 'tab-biography'), n: 1 },
    { loc: tid(page, 'f-place'), n: 2 },
    { loc: tid(page, 'f-profession'), n: 3 },
    { loc: tid(page, 'f-facts'), n: 4 },
    { loc: tid(page, 'f-save'), n: 5 },
  ]);
  await tid(page, 'f-save').click();
  await tid(page, 'tab-personal').click();
  await page.waitForTimeout(300);
  await shot(page, '04-hasil-ubah', [
    { loc: tid(page, 'selected-name'), n: 1 },
    { loc: tid(page, 'personal-table'), n: 2 },
    { loc: card(page, 'Dimas'), n: 3 },
  ]);

  // Add relatives
  await tid(page, 'add-partner').click();
  await tid(page, 'add-partner-submit').click();
  await page.waitForTimeout(900); // the new partner is selected and its pop-up opens beside it
  await shot(page, '05-tambah-kerabat', [
    { loc: tid(page, 'add-parents'), n: 1 },
    { loc: tid(page, 'add-sibling'), n: 2 },
    { loc: tid(page, 'add-partner'), n: 3 },
    { loc: tid(page, 'add-child'), n: 4 },
    { loc: card(page, 'Pasangan dari Dimas'), n: 5 },
  ]);
  await pickCard(page, 'Dimas');
  await tid(page, 'add-child').click();
  await shot(page, '06-dialog-anak', [
    { loc: page.locator('.choice').nth(0), n: 1 },
    { loc: page.locator('.choice').nth(1), n: 2 },
    { loc: page.locator('.choice').nth(2), n: 3 },
    { loc: tid(page, 'add-child-submit'), n: 4 },
  ]);
  await tid(page, 'add-child-submit').click();
  await page.waitForTimeout(500);
  await shot(page, '07-anak-ditambah', [{ loc: card(page, 'Anak dari Dimas'), n: 1 }, { loc: tid(page, 'selected-name'), n: 2 }]);

  // Photo
  await pickCard(page, 'Dimas');
  await tid(page, 'tab-image').click();
  const avatar = path.join(DEMO, 'foto-contoh.png');
  await makeAvatar(page, avatar);
  await tid(page, 'upload-image').setInputFiles(avatar);
  await tid(page, 'crop-dialog').waitFor();
  await page.waitForTimeout(300);
  await shot(page, '08-potong-foto', [
    { loc: page.locator('.crop-stage'), n: 1 },
    { loc: page.locator('.crop-stage ~ label input, .modal input[type=range]'), n: 2 },
    { loc: tid(page, 'crop-apply'), n: 3 },
  ]);
  await tid(page, 'crop-apply').click();
  await page.waitForTimeout(700);
  await shot(page, '09-foto-terpasang', [{ loc: card(page, 'Dimas').locator('circle.ring'), n: 1 }, { loc: tid(page, 'delete-image'), n: 2 }]);

  // Delete rules
  await pickCard(page, 'Dimas');
  await tid(page, 'delete-person').click();
  await page.waitForTimeout(200);
  await shot(page, '10-hapus-ditolak', [{ loc: tid(page, 'message-dialog'), n: 1 }]);
  await tid(page, 'message-ok').click();
  await ctx.close();
});

// ---------------------------------------------------------------------------
// Part B: imported demo family
// ---------------------------------------------------------------------------
parts.push(async () => {
  const { ctx, page } = await newPage();
  await tid(page, 'btn-open').click();
  await page.waitForTimeout(250);
  await page.setViewportSize({ width: 1400, height: 1180 });
  const choice = (id) => page.locator('.choice').filter({ has: tid(page, id) });
  await shot(page, '11-dialog-buka', [
    { loc: choice('open-file-input'), n: 1 },
    { loc: tid(page, 'open-drive'), n: 2 },
    { loc: choice('merge-file-input'), n: 3 },
    { loc: tid(page, 'open-duplicates'), n: 4 },
    { loc: choice('link-folder-input'), n: 5 },
    { loc: tid(page, 'new-tree'), n: 6 },
  ]);
  await page.setViewportSize({ width: 1400, height: 860 });
  await tid(page, 'open-file-input').setInputFiles(path.join(DEMO, 'keluarga-contoh.ged'));
  await tid(page, 'open-report').waitFor();
  await shot(page, '12-laporan-impor', [{ loc: tid(page, 'open-report'), n: 1 }]);
  await tid(page, 'open-close').click();
  await page.waitForTimeout(900);
  await pickCard(page, 'Dimas');
  await shot(page, '13-pohon-lengkap', [
    { loc: card(page, 'Hadi'), n: 1 },
    { loc: card(page, 'Dimas'), n: 2 },
    { loc: card(page, 'Naura'), n: 3 },
    { loc: page.locator('.view-info'), n: 4 },
  ]);

  // Generations: 1 up / 1 down around Dimas
  await tid(page, 'focus-person').click();
  for (let i = 0; i < 11; i++) await tid(page, 'gen-up-minus').click();
  await tid(page, 'gen-up-plus').click();
  for (let i = 0; i < 11; i++) await tid(page, 'gen-down-minus').click();
  await tid(page, 'gen-down-plus').click();
  await page.waitForTimeout(700);
  await shot(page, '14-kontrol-generasi', [
    { loc: tid(page, 'gen-control'), n: 1 },
    { loc: tid(page, 'gen-up-value'), n: 2 },
    { loc: tid(page, 'gen-down-value'), n: 3 },
    { loc: page.locator('.view-info'), n: 4 },
    { loc: card(page, 'Dimas'), n: 5 },
  ]);
  // back to All
  for (let i = 0; i < 11; i++) await tid(page, 'gen-up-plus').click();
  for (let i = 0; i < 11; i++) await tid(page, 'gen-down-plus').click();
  await page.waitForTimeout(500);

  // Search
  await tid(page, 'btn-search').click();
  await tid(page, 'search-input').fill('mal');
  await page.waitForTimeout(300);
  await shot(page, '15-pencarian', [
    { loc: tid(page, 'search-input'), n: 1 },
    { loc: tid(page, 'search-count'), n: 2, pos: 'tr' },
    { loc: page.locator('.search-results'), n: 3 },
  ]);
  await tid(page, 'search-input').fill('naura');
  await tid(page, 'search-input').press('Enter');
  await page.waitForTimeout(800);
  await shot(page, '16-hasil-cari', [{ loc: card(page, 'Naura'), n: 1 }, { loc: tid(page, 'selected-name'), n: 2 }]);

  // Settings
  await tid(page, 'btn-settings').click();
  await tid(page, 'set-date-format').selectOption('DD.MM.YYYY');
  await tid(page, 'set-profession').check();
  await tid(page, 'set-tree-style').selectOption('framed');
  await page.waitForTimeout(400);
  await shot(page, '17-pengaturan-pohon', [
    { loc: tid(page, 'set-date-format'), n: 1 },
    { loc: tid(page, 'set-font-size'), n: 2 },
    { loc: tid(page, 'set-tree-style'), n: 3 },
    { loc: tid(page, 'set-profession'), n: 4 },
    { loc: tid(page, 'set-theme-dark'), n: 5 },
    { loc: tid(page, 'settings-menu').getByTestId('lang-select'), n: 6 },
    { loc: tid(page, 'set-trace'), n: 7 },
  ]);
  // Dark + lineage animation highlight
  await tid(page, 'set-theme-dark').click();
  await tid(page, 'set-tree-style').selectOption('plain');
  await tid(page, 'set-trace').check();
  await page.keyboard.press('Escape'); // closes the settings popover
  await page.waitForTimeout(200);
  await pickCard(page, 'Dimas');
  await page.waitForTimeout(600);
  await shot(page, '18-tema-gelap', [{ loc: card(page, 'Dimas'), n: 1 }, { loc: page.locator('circle.ring[data-gender=female]').first(), n: 2 }]);
  await tid(page, 'btn-theme').click();
  await page.waitForTimeout(300);

  // Manual layout
  await tid(page, 'btn-center').click();
  await page.waitForTimeout(700);
  await tid(page, 'btn-manual').click();
  await page.waitForTimeout(600);
  await shot(page, '19-info-manual', [{ loc: tid(page, 'manual-info'), n: 1 }]);
  await page.waitForTimeout(3200);
  await tid(page, 'manual-continue').click();
  await page.waitForTimeout(500);
  const handle = card(page, 'Fajar').locator('.move-handle rect');
  const hb = await handle.boundingBox();
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + hb.width / 2 + 90, hb.y + hb.height / 2, { steps: 8 });
  await page.mouse.up();
  await shot(page, '20-mode-manual', [
    { loc: card(page, 'Fajar').locator('.move-handle'), n: 1 },
    { loc: page.locator('.control-point').first(), n: 2, outline: false },
    { loc: tid(page, 'manual-save'), n: 3 },
    { loc: tid(page, 'manual-cancel'), n: 4 },
  ]);
  await tid(page, 'manual-save').click();
  await page.waitForTimeout(400);

  // Export (wait for the manual-layout toast to disappear first)
  await page.waitForTimeout(3500);
  await tid(page, 'btn-export').click();
  await page.waitForTimeout(250);
  await shot(page, '21-dialog-ekspor', [
    { loc: tid(page, 'export-kind-png'), n: 1 },
    { loc: tid(page, 'export-kind-ged'), n: 2 },
    { loc: tid(page, 'export-kind-txt'), n: 3 },
    { loc: tid(page, 'export-scope-view'), n: 4 },
    { loc: tid(page, 'export-density-compact'), n: 5 },
    { loc: tid(page, 'export-run'), n: 6 },
  ]);
  await tid(page, 'export-scope-all').click();
  for (const d of ['compact', 'normal', 'detailed']) {
    await tid(page, `export-density-${d}`).click();
    const [dl] = await Promise.all([page.waitForEvent('download'), tid(page, 'export-run').click()]);
    fs.copyFileSync(await dl.path(), path.join(IMG, `ekspor-${d}.png`));
    console.log('export', d);
    await tid(page, 'btn-export').click();
    await tid(page, 'export-kind-png').click();
    await tid(page, 'export-scope-all').click();
  }
  await tid(page, 'export-kind-txt').click();
  const [txt] = await Promise.all([page.waitForEvent('download'), tid(page, 'export-run').click()]);
  fs.copyFileSync(await txt.path(), path.join(DEMO, 'contoh-dokumen-silsilah.txt'));
  await tid(page, 'btn-export').click();
  await tid(page, 'export-kind-ged').click();
  const [ged] = await Promise.all([page.waitForEvent('download'), tid(page, 'export-run').click()]);
  fs.copyFileSync(await ged.path(), path.join(DEMO, 'contoh-ekspor.ged'));
  // Save as .sambung so the status chip reads 'tersimpan'
  await tid(page, 'btn-save').click();
  const [saved] = await Promise.all([page.waitForEvent('download'), tid(page, 'save-download').click()]);
  await saved.path();
  await page.waitForTimeout(500);
  await shot(page, '22-simpan-selesai', [{ loc: page.locator('.status-chip'), n: 1 }, { loc: tid(page, 'toast'), n: 2 }]);

  // Bahasa Jawa
  await tid(page, 'btn-settings').click();
  await tid(page, 'settings-menu').getByTestId('lang-select').selectOption('jv');
  await page.keyboard.press('Escape'); // close the settings so the editor pop-up shows
  await page.waitForTimeout(3500); // let the export toasts fade
  await shot(page, '23-bahasa-jawa', [{ loc: tid(page, 'btn-settings'), n: 1 }, { loc: tid(page, 'btn-open'), n: 2 }, { loc: tid(page, 'editor-popup'), n: 3 }]);
  await ctx.close();
});

// ---------------------------------------------------------------------------
// Part C: card action menu and keyboard shortcuts (desktop)
// ---------------------------------------------------------------------------
parts.push(async () => {
  const { ctx, page } = await newPage();
  await importDemo(page);
  await tid(page, 'open-close').click();
  await page.waitForTimeout(900);
  await pickCard(page, 'Dimas');
  await card(page, 'Dimas').locator('.card-bg').click({ button: 'right', force: true });
  await tid(page, 'person-menu').waitFor();
  await page.waitForTimeout(250);
  await shot(page, '29-menu-kartu', [
    { loc: tid(page, 'card-more'), n: 1, pos: 'tl' },
    { loc: tid(page, 'pm-addChild'), n: 2 },
    { loc: tid(page, 'pm-delete'), n: 3 },
  ]);
  await page.keyboard.press('Escape');
  await tid(page, 'tree-canvas').focus();
  await page.keyboard.press('Control+h');
  await tid(page, 'shortcuts-dialog').waitFor();
  await page.waitForTimeout(250);
  await shot(page, '30-pintasan', [
    { loc: tid(page, 'shortcuts-filter'), n: 1 },
    { loc: tid(page, 'shortcut-group-file'), n: 2, pos: 'tr' },
    { loc: tid(page, 'shortcut-edit'), n: 3, pos: 'tr' },
  ]);
  await page.keyboard.press('Escape');

  // The editor pop-up beside the selected card, the unsaved-changes prompt and the pinned panel.
  await tid(page, 'btn-center').click();
  await page.waitForTimeout(700);
  await pickCard(page, 'Bambang');
  await page.waitForTimeout(600);
  await shot(page, '31-popup-penyunting', [
    { loc: card(page, 'Bambang'), n: 1 },
    { loc: tid(page, 'editor-popup'), n: 2, pos: 'tl' },
    { loc: tid(page, 'editor-pin'), n: 3 },
    { loc: tid(page, 'editor-close'), n: 4, pos: 'tr' },
  ]);
  await tid(page, 'editor-popup').getByTestId('edit-person').click();
  await tid(page, 'f-given').fill('Bambang Santoso');
  await page.keyboard.press('Escape');
  await tid(page, 'unsaved-dialog').waitFor();
  await page.waitForTimeout(250);
  await shot(page, '33-konfirmasi-perubahan', [
    { loc: tid(page, 'unsaved-save'), n: 1 },
    { loc: tid(page, 'unsaved-discard'), n: 2 },
    { loc: tid(page, 'unsaved-cancel'), n: 3 },
  ]);
  await tid(page, 'unsaved-discard').click();
  await pickCard(page, 'Bambang');
  await tid(page, 'editor-pin').click();
  await page.waitForTimeout(700);
  await shot(page, '32-panel-tersemat', [
    { loc: tid(page, 'editor-panel'), n: 1, pos: 'tc' },
    { loc: tid(page, 'panel-resizer'), n: 2, outline: false },
    { loc: tid(page, 'editor-unpin'), n: 3 },
  ]);
  await tid(page, 'editor-unpin').click();
  await page.waitForTimeout(400);

  // Canvas backgrounds: plain colour, pattern, picture.
  await tid(page, 'btn-settings').click();
  await tid(page, 'bg-kind-solid').click();
  await tid(page, 'bg-swatch-sogan').click();
  await page.waitForTimeout(400);
  await shot(page, '34-latar-polos', [
    { loc: tid(page, 'bg-kind-solid'), n: 1 },
    { loc: tid(page, 'bg-swatch-sogan'), n: 2 },
    { loc: tid(page, 'bg-custom'), n: 3, pos: 'tr' },
    { loc: tid(page, 'bg-reset'), n: 4 },
  ]);
  await tid(page, 'bg-kind-tiles').click();
  await tid(page, 'bg-motif-kawung').click();
  await page.waitForTimeout(400);
  await shot(page, '35-latar-motif', [
    { loc: tid(page, 'bg-motif-kawung'), n: 1 },
    { loc: tid(page, 'bg-scale'), n: 2 },
    { loc: tid(page, 'bg-motif-color'), n: 3, pos: 'tr' },
  ]);
  await tid(page, 'bg-kind-image').click();
  const landscape = path.join(DEMO, 'latar-contoh.jpg');
  await makeLandscape(page, landscape);
  await tid(page, 'bg-image-input').setInputFiles(landscape);
  await tid(page, 'bg-fit-cover').waitFor();
  await page.waitForTimeout(600);
  await shot(page, '36-latar-gambar', [
    { loc: tid(page, 'bg-fit-cover'), n: 1 },
    { loc: tid(page, 'bg-fade'), n: 2 },
    { loc: tid(page, 'bg-blur'), n: 3 },
    { loc: tid(page, 'bg-motion-fixed'), n: 4 },
  ]);
  await ctx.close();
});

// ---------------------------------------------------------------------------
// Part D: mobile
// ---------------------------------------------------------------------------
parts.push(async () => {
  const { ctx, page } = await newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  await tid(page, 'btn-more').tap();
  await tid(page, 'btn-open').tap();
  await tid(page, 'open-file-input').setInputFiles(path.join(DEMO, 'keluarga-contoh.ged'));
  await tid(page, 'open-report').waitFor();
  await tid(page, 'open-close').tap();
  await page.waitForTimeout(900);
  const tapCard = async (name) => {
    await card(page, name).locator('.card-bg').tap({ force: true }); // small scale: text overlays the hit point
    await page.waitForTimeout(600);
  };
  // Re-root on Dimas, then limit to 1 generation each way so the cards are readable on a phone.
  await tapCard('Dimas');
  await tid(page, 'focus-person').tap();
  await tid(page, 'sheet-grip').tap(); // collapse the sheet to its bar
  await page.waitForTimeout(500);
  await tid(page, 'gen-chip').tap();
  const gens = tid(page, 'gen-popover');
  await gens.waitFor();
  for (const way of ['up', 'down']) {
    while (await gens.getByTestId(`gen-${way}-minus`).isEnabled()) await gens.getByTestId(`gen-${way}-minus`).tap();
    await gens.getByTestId(`gen-${way}-plus`).tap();
  }
  await page.waitForTimeout(600);
  await shot(page, '27-mobile-generasi', [
    { loc: gens.getByTestId('gen-control'), n: 1 },
    { loc: gens.getByTestId('gen-all'), n: 2 },
  ]);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(900);

  await tid(page, 'btn-more').tap();
  const more = tid(page, 'more-menu');
  await more.waitFor();
  await page.waitForTimeout(250);
  await shot(page, '26-mobile-menu', [
    { loc: tid(page, 'btn-open'), n: 1 },
    { loc: tid(page, 'more-manual'), n: 2 },
    { loc: tid(page, 'more-theme'), n: 3 },
    { loc: tid(page, 'more-lang-id'), n: 4 },
    { loc: tid(page, 'more-reset'), n: 5 },
  ]);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(600);
  await shot(page, '24-mobile-pohon', [
    { loc: tid(page, 'btn-share'), n: 1, pos: 'bl' },
    { loc: tid(page, 'btn-more'), n: 2, pos: 'bl' },
    { loc: tid(page, 'sheet-grip'), n: 3 },
    { loc: page.locator('.zoom-controls'), n: 4 },
    { loc: tid(page, 'gen-chip'), n: 5 },
  ]);
  await tapCard('Dimas');
  await page.waitForTimeout(400);
  await shot(page, '25-mobile-editor', [
    { loc: card(page, 'Dimas'), n: 1 },
    { loc: tid(page, 'sheet-drag'), n: 2 },
    { loc: tid(page, 'add-child'), n: 3 },
  ]);
  // Camera on the phone: the Image tab offers the device camera next to the gallery.
  await tid(page, 'tab-image').tap();
  await tid(page, 'camera-image').waitFor({ state: 'attached' });
  await page.locator('label', { has: tid(page, 'camera-image') }).scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  await shot(page, '37-mobile-kamera', [
    { loc: page.locator('label', { has: tid(page, 'camera-image') }), n: 1 },
    { loc: page.locator('label', { has: tid(page, 'upload-image') }), n: 2 },
  ]);
  await tid(page, 'tab-personal').tap();
  // Long-press a card for its action menu.
  const bg = card(page, 'Dimas').locator('.card-bg');
  const b = await bg.boundingBox();
  const at = { pointerType: 'touch', isPrimary: true, pointerId: 9, clientX: b.x + b.width / 2, clientY: b.y + 14, bubbles: true, button: 0, buttons: 1 };
  await bg.dispatchEvent('pointerdown', at);
  await page.waitForTimeout(650);
  await bg.dispatchEvent('pointerup', { ...at, buttons: 0 });
  await tid(page, 'person-menu').waitFor();
  await page.waitForTimeout(300);
  await shot(page, '28-mobile-menu-kartu', [{ loc: tid(page, 'person-menu'), n: 1 }]);
  await ctx.close();
});

// ---------------------------------------------------------------------------
// Several trees on one device, and merging a relative's tree
// ---------------------------------------------------------------------------
parts.push(async () => {
  const { ctx, page } = await newPage({ viewport: { width: 1400, height: 1080 } });
  const person = (id, given, sex, rest) => `0 @${id}@ INDI\n1 NAME ${given}\n1 SEX ${sex}\n${rest}`;
  const relative = '0 HEAD\n1 CHAR UTF-8\n'
    + person('I1', 'Agus /Pratama/', 'M', '1 BIRT\n2 DATE 1960\n1 FAMS @F1@\n')
    + person('I2', 'Lestari /Santoso/', 'F', '1 BIRT\n2 DATE 21 SEP 1962\n1 OCCU Dokter gigi\n1 FAMS @F1@\n')
    + person('I3', 'Wulan /Pratama/', 'F', '1 BIRT\n2 DATE 1999\n1 FAMC @F1@\n')
    + '0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 CHIL @I3@\n1 MARR\n2 DATE 1986\n0 TRLR\n';
  await tid(page, 'btn-open').click();
  await tid(page, 'open-file-input').setInputFiles({ name: 'keluarga-lestari.ged', mimeType: 'text/plain', buffer: Buffer.from(relative) });
  await tid(page, 'open-report').waitFor();
  await tid(page, 'open-file-input').setInputFiles(path.join(DEMO, 'keluarga-contoh.ged'));
  const lestari = tid(page, 'tree-row').filter({ hasText: 'lestari' });
  await lestari.getByTestId('tree-merge').waitFor();
  await tid(page, 'open-close').click();
  await tid(page, 'btn-open').click();
  await lestari.getByTestId('tree-merge').waitFor();
  await page.waitForTimeout(300);
  await shot(page, '38-daftar-pohon', [
    { loc: page.locator('.tree-list li.on'), n: 1 },
    { loc: lestari.getByTestId('tree-open'), n: 2 },
    { loc: lestari.getByTestId('tree-merge'), n: 3 },
    { loc: lestari.getByTestId('tree-delete'), n: 4 },
  ]);
  await lestari.getByTestId('tree-merge').click();
  await tid(page, 'merge-all-same').click();
  await page.waitForTimeout(400);
  await shot(page, '39-gabung', [
    { loc: tid(page, 'merge-suggestions'), n: 1 },
    { loc: tid(page, 'merge-new'), n: 2 },
    { loc: tid(page, 'merge-conflict'), n: 3 },
    { loc: tid(page, 'merge-apply'), n: 4 },
  ]);
  await ctx.close();
});

// ---------------------------------------------------------------------------
// Part G: saving, and Google Drive (answers made up here; Google is never contacted)
// ---------------------------------------------------------------------------
parts.push(async () => {
  const { ctx, page } = await newPage();
  await ctx.route('https://accounts.google.com/**', (route) => route.fulfill({ contentType: 'text/javascript', body: `window.google = { accounts: { oauth2: {
    initTokenClient: (c) => ({ requestAccessToken: () => c.callback({ access_token: 'x', expires_in: 3599 }) }), hasGrantedAllScopes: () => true } } };` }));
  const file = (id, name, day, people, size, encrypted) => ({ id, name: `${name}.sambung`, modifiedTime: `2026-12-${day}T09:30:00Z`, size, headRevisionId: id, appProperties: { people, encrypted } });
  await ctx.route('https://www.googleapis.com/**', (route) => route.fulfill({
    headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, contentType: 'application/json',
    body: JSON.stringify(route.request().url().includes('/about')
      ? { user: { emailAddress: 'nama.anda@example.com' } }
      : { files: [file('a', 'Keluarga Pratama', 28, '42', '6400000', '1'), file('b', 'Keluarga Lestari', 12, '18', '310000', '0')] }),
  }));
  await importDemo(page);
  await tid(page, 'open-close').click();
  await tid(page, 'btn-save').click();
  await tid(page, 'save-protect').check();
  await page.waitForTimeout(300);
  await shot(page, '40-simpan-cadangan', [
    { loc: page.locator('.check', { has: tid(page, 'save-protect') }), n: 1 },
    { loc: tid(page, 'save-drive'), n: 2 },
    { loc: tid(page, 'save-download'), n: 3 },
  ]);
  await tid(page, 'save-cancel').click();
  await tid(page, 'btn-open').click();
  await tid(page, 'open-drive').click();
  await tid(page, 'drive-signin').click();
  await tid(page, 'drive-pick').first().waitFor();
  await page.waitForTimeout(300);
  await shot(page, '41-buka-google-drive', [
    { loc: tid(page, 'drive-file').first(), n: 1 },
    { loc: tid(page, 'drive-pick').first(), n: 2, pos: 'tr' },
    { loc: page.locator('.drive-account'), n: 3 },
  ]);
  await ctx.close();
});

// ---------------------------------------------------------------------------
// Part H: filling in together (the Drive of the tests; Google is never contacted)
// ---------------------------------------------------------------------------
parts.push(async () => {
  const OWNER = { email: 'nama.anda@example.com', name: 'Nama Anda' };
  const ANI = { email: 'ani@example.com', name: 'Ani Contoh' };
  const drive = new FakeDrive([OWNER, ANI]);
  const { ctx, page } = await newPage();
  await drive.attach(ctx, OWNER);
  await importDemo(page);
  await tid(page, 'open-close').click();
  await tid(page, 'btn-share').click();
  await tid(page, 'drive-signin').click();
  await tid(page, 'share-create').click();
  await tid(page, 'share-email').fill(ANI.email);
  await tid(page, 'share-invite').click();
  await tid(page, 'share-people').waitFor();
  const link = await tid(page, 'share-link').inputValue();
  await tid(page, 'share-close').click();

  const { ctx: theirs, page: ani } = await newPage();
  await drive.attach(theirs, ANI);
  await ani.goto(link);
  await tid(ani, 'drive-signin').click();
  await tid(ani, 'helper-pick').click();
  await ani.getByRole('button', { name: 'Pilih file undangan' }).click();
  await tid(ani, 'share-banner').waitFor();
  const edit = async (name, field, value) => {
    await tid(ani, 'btn-search').click();
    await tid(ani, 'search-input').fill(name);
    await tid(ani, 'search-input').press('Enter');
    await tid(ani, 'edit-person').click();
    await tid(ani, 'tab-biography').click();
    await tid(ani, field).fill(value);
    await tid(ani, 'f-save').click();
    await tid(ani, 'edit-form').waitFor({ state: 'detached' });
  };
  await edit('Wahyu', 'f-profession', 'Guru');
  await edit('Wahyu', 'f-facts', 'Senang bermain gamelan.');
  await ani.getByTestId('toast').waitFor({ state: 'detached' }).catch(() => undefined);
  await ani.waitForTimeout(600);
  await shot(ani, '43-mengisi-pohon-kerabat', [
    { loc: tid(ani, 'share-banner'), n: 1 },
    { loc: tid(ani, 'status-chip'), n: 2 },
    { loc: tid(ani, 'btn-save'), n: 3 },
  ]);
  await tid(ani, 'banner-send').click();
  await tid(ani, 'helper-go').click();
  await tid(ani, 'helper-result').waitFor();
  await theirs.close();

  await tid(page, 'btn-share').click();
  await tid(page, 'share-people').waitFor();
  await page.waitForTimeout(400);
  await tid(page, 'share-link').evaluate((el) => (el.value = 'https://sambungdulur.abdurrm.my.id/#bersama=…'));
  await shot(page, '42-lengkapi-bersama', [
    { loc: tid(page, 'share-link'), n: 1 },
    { loc: tid(page, 'share-review'), n: 2 },
    { loc: tid(page, 'share-publish'), n: 3, pos: 'tr' },
    { loc: tid(page, 'share-email'), n: 4 },
    { loc: page.locator('.check', { has: tid(page, 'share-anyone') }), n: 5 },
    { loc: tid(page, 'share-stop'), n: 6 },
  ]);
  await tid(page, 'share-review').click();
  await tid(page, 'merge-dialog').waitFor();
  for (const s of await page.locator('[data-testid="merge-dialog"] details:not([open]) > summary').all()) await s.click();
  await page.waitForTimeout(300);
  await shot(page, '44-tinjau-isian', [
    { loc: page.getByTestId('merge-item').first(), n: 1 },
    { loc: tid(page, 'merge-apply'), n: 2 },
  ]);
  await ctx.close();
});

await Promise.all(parts.map((part) => part()));
await browser.close();
if (missing) {
  console.error(`${missing} marker(s) had no element to point at`);
  process.exit(1);
}
console.log('done');
